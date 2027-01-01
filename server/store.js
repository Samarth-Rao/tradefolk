// Permanent storage on hosts whose disk is wiped at every restart. With a Postgres database configured, everything in
// DATA_DIR is loaded from it at start and copied back within about a second of a change. Without one, this does nothing
// and the files are all there is. Rooms are a row each; the other files are kept whole, games.jsonl line by line.
//
// One server writes at a time. In a deploy the new server starts while the old one still runs: it asks for the data,
// the old one saves a last time and lets go, and requests that reach the new one meanwhile wait for that.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const FILE = /^(chat\.json|auth\/(accounts|sessions)\.json|ranked\/[\w-]+\.jsonl?)$/; // rooms.json is kept as rows
const TICK = 1000, BEAT = 2000, STALE = 10; // ms, ms, seconds without a sign of life before a server counts as gone
const QUIET = 60e3, SLOW_BEAT = 4500; // after QUIET ms without a change the sign of life comes less often, still well within STALE
const STRAY = 15e3; // visitors this long after a handover: the host did not move them
const HOLD_MAX = 500, HOLD_MS = 45e3;
const OTHER = /^((redis|mysql|mariadb|mongodb|amqp|mssql|sqlserver)[a-z+]*:\/\/|(6379|3306|27017|5672|1433)$)/m; // another kind of service, by its address or port
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

/** Connection settings from DATABASE_URL, or from the services c2a attaches (C2A_SYSTEM_ENV, JSON). Null: no database. */
export function dbConfig(env = process.env, log = console.error) {
  if (env.DATABASE_URL) return { connectionString: env.DATABASE_URL };
  if (!env.C2A_SYSTEM_ENV) return null;
  let all; try { all = JSON.parse(env.C2A_SYSTEM_ENV); } catch { throw new Error('C2A_SYSTEM_ENV is not valid JSON'); }
  const seen = [];
  for (const [name, raw] of Object.entries(all.binding || all.bindings || {})) {
    const flat = {};
    const walk = (o) => { for (const [k, v] of Object.entries(o || {})) {
      if (v && typeof v === 'object') walk(v);
      else if (typeof v === 'string' && /^\s*\{/.test(v)) { try { walk(JSON.parse(v)); } catch { flat[k.toLowerCase().replace(/[^a-z]/g, '')] = v; } }
      else if (v != null && v !== '') flat[k.toLowerCase().replace(/[^a-z]/g, '')] ??= String(v);
    } };
    let b = raw; if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = { url: b }; } }
    walk(b);
    if (OTHER.test(Object.values(flat).join('\n')) || /^(?!.*(postgres|pg|rds)).+/i.test(flat.engine || flat.dbtype || '')) { seen.push(`${name}: not Postgres`); continue; }
    const pick = (...ks) => ks.map((k) => flat[k]).find((v) => v);
    const url = Object.values(flat).find((v) => /^postgres(ql)?:\/\//.test(v));
    if (url) return { connectionString: url };
    let host = pick('host', 'hostname', 'dbhost', 'postgreshost', 'pghost', 'endpoint', 'address', 'endpointaddress', 'server');
    const user = pick('username', 'user', 'masterusername', 'dbuser', 'dbusername', 'postgresuser', 'pguser');
    const password = pick('password', 'masterpassword', 'masteruserpassword', 'dbpassword', 'postgrespassword', 'pgpassword');
    let port = Number(pick('port', 'dbport', 'postgresport', 'pgport', 'endpointport')) || 5432;
    if (host && user && password) {
      const m = host.match(/^([^:/]+):(\d+)$/); if (m) { host = m[1]; port = Number(m[2]); }
      return { host, port, user, password, database: pick('database', 'dbname', 'databasename', 'postgresdb', 'pgdatabase') || 'postgres' };
    }
    seen.push(`${name}: ${Object.keys(flat).join(', ') || 'empty'}`); // names only, never values
  }
  if (seen.length) log(`store: no Postgres login found in the attached services. Their fields: ${seen.join('; ')}`);
  return null;
}

// What the attached-services variable looks like: names only.
function attached(env) {
  if (env.C2A_SYSTEM_ENV == null) return 'C2A_SYSTEM_ENV is not set';
  try { const o = JSON.parse(env.C2A_SYSTEM_ENV); return `C2A_SYSTEM_ENV has ${Object.entries(o).map(([k, v]) => `${k}(${v && typeof v === 'object' ? Object.keys(v).join(' ') : typeof v})`).join(', ') || 'nothing'}`; } catch { return 'C2A_SYSTEM_ENV is not JSON'; }
}

const TABLES = `
create table if not exists tf_owner (id int primary key, epoch bigint not null, holder text not null, beat timestamptz not null, released boolean not null, wanted text);
alter table tf_owner add column if not exists rev bigint not null default 0;
create table if not exists tf_rooms (id text primary key, body text not null, updated timestamptz not null default now());
create table if not exists tf_docs (name text primary key, body text not null, updated timestamptz not null default now());
create table if not exists tf_lines (name text, n int, line text not null, primary key (name, n));`;

/**
 * Null without a database. Otherwise resolves once this server owns the data and DATA_DIR holds it.
 * seedDir: files shipped with the code (the bot ratings), used until the database has its own.
 */
export async function openStore({ dir, seedDir, port, env = process.env, log = console.log }) {
  const cfg = dbConfig(env);
  if (!cfg) {
    // On a host like c2a (K_SERVICE is set there) the files go at the next restart: say so, with what might hold a login.
    if (env.K_SERVICE) log(`store: NO DATABASE, everything is lost at a restart. Settings here: ${Object.keys(env).filter((k) => /c2a|bind|database|postgres|^pg|^db/i.test(k)).join(', ') || 'none'}; services attached: ${attached(env)}`);
    return null;
  }
  const { default: pg } = await import('pg'); // only needed with a database
  const me = crypto.randomUUID();
  // Which release this is, where the host numbers them (K_REVISION: tradefolk-00030). Visitors are sent to the newest one,
  // so an older one that starts again, or starts late, must never take the data from it: nobody would reach the game.
  const rev = +(/-(\d+)$/.exec(env.K_REVISION || '')?.[1] || 0);
  if (cfg.connectionString) { // sslmode and the like in the address would override the settings below
    try { const u = new URL(cfg.connectionString); for (const k of [...u.searchParams.keys()]) if (/^(ssl|uselibpqcompat)/i.test(k)) u.searchParams.delete(k); cfg.connectionString = u.href; } catch { throw new Error('DATABASE_URL is not a valid address'); }
  }
  const local = /^(localhost|127\.0\.0\.1|\/.*)$/.test(cfg.host || (() => { try { return new URL(cfg.connectionString).hostname; } catch { return ''; } })());
  const ca = env.DATABASE_CA; // PEM text: also checks who the database is, not only that the line is encrypted
  const ssl = local || env.DATABASE_SSL === '0' ? false : ca ? { ca } : { rejectUnauthorized: false };
  const pool = new pg.Pool({ ...cfg, ssl, max: 2, connectionTimeoutMillis: 8000, statement_timeout: 20000, idle_in_transaction_session_timeout: 20000 });
  pool.on('error', (e) => log(`store: connection lost: ${e.message}`));

  // ---- the public port is open from the start; requests wait here until the game can answer them
  let app = null, gone = false, lostAt = 0, asked = 0; // asked: when a visitor last came here although the data is elsewhere
  const held = [];
  const refuse = (res) => { if (res.headersSent || res.destroyed) return; res.writeHead(503, { 'content-type': 'application/json', 'retry-after': '3', 'cache-control': 'no-store', connection: 'close' }); res.end('{"error":"The server is restarting. Try again in a moment."}'); };
  const front = http.createServer((req, res) => {
    if (gone) { asked = Date.now(); return refuse(res); }
    if (app) return app.emit('request', req, res);
    if (held.length >= HOLD_MAX) return refuse(res);
    const h = { req, res, t: setTimeout(() => { held.splice(held.indexOf(h), 1); refuse(res); }, HOLD_MS) };
    held.push(h);
  });
  if (port != null) await new Promise((ok, no) => { front.once('error', no); front.listen(port, ok); });

  async function tx(fn) {
    const c = await pool.connect();
    let bad;
    const lost = (e) => { bad = e; }; // a cut connection fails the query too; unheard, it would end the process
    c.on('error', lost);
    try { await c.query('begin'); const r = await fn(c); await c.query('commit'); return r; }
    catch (e) { bad = e; try { await c.query('rollback'); } catch {} throw e; }
    finally { c.off('error', lost); c.release(bad); }
  }

  // ---- owning the data
  let epoch = null;
  const claim = () => tx(async (c) => {
    await c.query('select pg_advisory_xact_lock(74726164)'); // two new servers at once: one after the other
    await c.query(TABLES);
    const { rows: [o] } = await c.query(`select epoch, released, rev, wanted, beat < now() - interval '${STALE} seconds' as stale from tf_owner where id = 1 for update`);
    if (o && !o.released && !o.stale) { if (rev >= +o.rev) await c.query('update tf_owner set wanted = $1 where id = 1', [me]); return false; }
    if (o && o.wanted && !o.stale && rev < +o.rev) return false; // given up for a newer one, which takes it in a moment
    const { rows: [n] } = await c.query(`insert into tf_owner (id, epoch, holder, beat, released, wanted, rev) values (1, 1, $1, now(), false, null, $2)
      on conflict (id) do update set epoch = tf_owner.epoch + 1, holder = $1, beat = now(), released = false, wanted = null, rev = $2 returning epoch`, [me, rev]);
    epoch = n.epoch; return true;
  });
  for (let said = '';;) { // never start without the data: that would look like everything was lost
    let why = 'waiting for the running server to save';
    try { if (await claim()) break; } catch (e) { why = `database not reachable: ${e.code || ''} ${e.message}`; }
    if (why !== said) log(`store: ${said = why}`);
    await sleep(500);
  }

  const alive = setInterval(() => pool.query('update tf_owner set beat = now() where id = 1 and epoch = $1 and not released', [epoch]).catch(() => {}), BEAT); // until saving starts

  // ---- loading
  const sentDocs = new Map(), sentLines = new Map(), sentRooms = new Map(); // what the database has: hash, line count, JSON
  const full = (n) => path.join(dir, ...n.split('/'));
  const write = (n, text) => { fs.mkdirSync(path.dirname(full(n)), { recursive: true }); fs.writeFileSync(full(n), text, { mode: 0o600 }); };
  const list = () => ['', 'auth', 'ranked'].flatMap((d) => { try { return fs.readdirSync(path.join(dir, d)).map((f) => (d ? d + '/' : '') + f); } catch { return []; } }).filter((n) => FILE.test(n));
  const SEED = 'ranked/anchors.json'; // read before loading: seedDir may be DATA_DIR itself
  let seed = null; try { seed = fs.readFileSync(path.join(seedDir, ...SEED.split('/')), 'utf8'); } catch {}
  async function load() {
    const [docs, lines, rooms] = await Promise.all([pool.query('select name, body from tf_docs'), pool.query('select name, n, line from tf_lines order by name, n'), pool.query('select id, body from tf_rooms')]);
    if (docs.rowCount || lines.rowCount || rooms.rowCount) for (const n of list()) fs.rmSync(full(n)); // the database is right, not leftovers
    for (const { name, body } of docs.rows) { write(name, body); sentDocs.set(name, sha(body)); }
    const files = new Map();
    for (const { name, line } of lines.rows) { if (!files.has(name)) files.set(name, []); files.get(name).push(line); }
    for (const [name, l] of files) { write(name, l.join('\n') + '\n'); sentLines.set(name, l.length); }
    if (docs.rowCount || rooms.rowCount) write('rooms.json', '[' + rooms.rows.map((r) => r.body).join(',') + ']');
    for (const r of rooms.rows) sentRooms.set(r.id, r.body);
    if (seed != null && !fs.existsSync(full(SEED))) write(SEED, seed);
    log(`store: loaded ${rooms.rowCount} rooms, ${docs.rowCount} files, ${lines.rowCount} game records`);
  }
  for (;;) { try { await load(); break; } catch (e) { log(`store: loading failed, trying again: ${e.message}`); await sleep(1000); } }

  // ---- saving
  let rooms = null, stats = new Map(), lastBeat = 0, lastChange = Date.now();
  function changes() {
    const docs = [], lines = [], put = [], del = [];
    for (const n of list()) {
      const st = fs.statSync(full(n)), mark = `${st.mtimeMs}:${st.size}:${st.ino}`;
      if (stats.get(n) === mark) continue;
      const text = fs.readFileSync(full(n), 'utf8');
      if (n.endsWith('.jsonl')) {
        const l = text.split('\n').slice(0, -1).filter(Boolean), from = sentLines.get(n) || 0;
        if (l.length > from) lines.push({ n, mark, from, l: l.slice(from), total: l.length }); else stats.set(n, mark);
      } else {
        const h = sha(text);
        if (sentDocs.get(n) === h || (n === SEED && !sentDocs.has(n) && text === seed)) stats.set(n, mark); else docs.push({ n, mark, text, h });
      }
    }
    if (rooms) {
      for (const [id, j] of rooms) if (sentRooms.get(id) !== j) put.push([id, j]);
      for (const id of sentRooms.keys()) if (!rooms.has(id)) del.push(id);
    }
    return { docs, lines, put, del, any: docs.length + lines.length + put.length + del.length > 0 };
  }
  /** Saves what changed. False when another server owns the data now, 'wanted' when one asks for it. */
  async function sync(release = false) {
    const ch = changes();
    if (ch.any) lastChange = Date.now();
    if (!ch.any && !release && Date.now() - lastBeat < (Date.now() - lastChange > QUIET ? SLOW_BEAT : BEAT)) return true;
    const own = await tx(async (c) => {
      // Also locks the row, so nobody can take over in the middle, and a server that lost the data writes nothing.
      const { rows: [o] } = await c.query('update tf_owner set beat = now(), released = $2 where id = 1 and epoch = $1 and not released returning wanted', [epoch, release]);
      if (!o) return null;
      for (const d of ch.docs) await c.query('insert into tf_docs (name, body) values ($1, $2) on conflict (name) do update set body = $2, updated = now()', [d.n, d.text]);
      for (const f of ch.lines) await c.query('insert into tf_lines select $1, n + $2::int, line from unnest($3::text[]) with ordinality as t(line, n) on conflict (name, n) do update set line = excluded.line', [f.n, f.from, f.l]);
      for (let i = 0; i < ch.put.length; i += 100) {
        const part = ch.put.slice(i, i + 100);
        await c.query('insert into tf_rooms (id, body) select * from unnest($1::text[], $2::text[]) on conflict (id) do update set body = excluded.body, updated = now()', [part.map((p) => p[0]), part.map((p) => p[1])]);
      }
      if (ch.del.length) await c.query('delete from tf_rooms where id = any($1)', [ch.del]);
      return o;
    });
    if (!own) return false;
    lastBeat = Date.now();
    for (const d of ch.docs) { sentDocs.set(d.n, d.h); stats.set(d.n, d.mark); }
    for (const f of ch.lines) { sentLines.set(f.n, f.total); stats.set(f.n, f.mark); }
    for (const [id, j] of ch.put) sentRooms.set(id, j);
    for (const id of ch.del) sentRooms.delete(id);
    return own.wanted && own.wanted !== me ? 'wanted' : true;
  }

  let flush = () => {}, timer = null, busy = Promise.resolve(), closing = false, failing = 0; // failing: since when
  const tick = () => { timer = setTimeout(() => { busy = step().finally(() => { if (!closing && !gone) tick(); }); }, TICK); };
  async function step() {
    try {
      const r = await sync();
      if (failing) { failing = 0; log('store: saving works again'); }
      if (r === true) return;
      gone = true; lostAt = Date.now(); app?.closeAllConnections?.();
      if (r === 'wanted') { flush(); log(await handOver() ? 'store: saved and handed over to the new server' : 'store: another server took the data before the last save'); } else log('store: another server owns the data now');
      front.closeAllConnections(); // players reconnect, to the new server
      idle();
    } catch (e) { if (!failing) log(`store: saving failed, will keep trying: ${e.message}`); failing ||= Date.now(); }
  }
  // Tries until it is saved, or until another server has the data (false).
  async function handOver() { for (let said = false; ; await sleep(500)) { try { return await sync(true); } catch (e) { if (!said) log(`store: last save failed, trying again: ${e.message}`); said = true; } } }
  // Normally the host stops this server now. If the new one never came up, or visitors still come here and not to it,
  // start afresh from the database: that takes the data back.
  function idle() {
    setTimeout(async () => {
      try {
        const { rows: [o] } = await pool.query(`select released or beat < now() - interval '${STALE} seconds' as free, rev from tf_owner where id = 1`);
        if (o?.free) { log('store: no server owns the data; restarting'); process.exit(1); }
        if (o && rev > 0 && rev >= +o.rev && asked - lostAt > STRAY) { log('store: visitors still come here, not to the owner of the data; restarting'); process.exit(1); }
      } catch {}
      idle();
    }, STALE * 1000);
  }

  return {
    /** Everything the game keeps in memory, written out just before the last save. */
    onFlush(fn) { flush = fn; },
    /** False once saving has failed for a minute, or when another server has taken over. */
    healthy: () => !gone && (!failing || Date.now() - failing < 60e3),
    /** Puts a backup (name -> text) in the place of everything. The caller must end the process: the next start loads it. */
    async restore(files) {
      clearTimeout(timer); closing = true; await busy; gone = true;
      await tx(async (c) => {
        const { rowCount } = await c.query('update tf_owner set released = true where id = 1 and epoch = $1 and not released', [epoch]);
        if (!rowCount) throw new Error('another server owns the data');
        await c.query('delete from tf_docs'); await c.query('delete from tf_lines'); await c.query('delete from tf_rooms');
        for (const [n, text] of Object.entries(files)) {
          if (n === 'rooms.json') { const l = JSON.parse(text); await c.query('insert into tf_rooms (id, body) select * from unnest($1::text[], $2::text[])', [l.map((r) => r.id), l.map((r) => JSON.stringify(r))]); }
          else if (n.endsWith('.jsonl')) await c.query('insert into tf_lines select $1, n, line from unnest($2::text[]) with ordinality as t(line, n)', [n, text.split('\n').filter(Boolean)]);
          else await c.query('insert into tf_docs (name, body) values ($1, $2)', [n, text]);
        }
      });
    },
    /** All rooms as id -> JSON. Saved at the next tick. */
    putRooms(map) { rooms = map; }, // also after `gone`: the last save comes then
    /** The game is ready: answer the waiting requests and everything after them. */
    serve(server) {
      app = server;
      clearInterval(alive);
      flush(); // rooms that so far were only in a file
      front.headersTimeout = server.headersTimeout; front.requestTimeout = server.requestTimeout; front.maxConnections = server.maxConnections;
      for (const h of held.splice(0)) { clearTimeout(h.t); if (!h.res.destroyed) server.emit('request', h.req, h.res); }
      tick();
      return front;
    },
    /** Shutdown: a last save, then the data is free for the next server. */
    async close() {
      if (closing) return; closing = true;
      clearTimeout(timer);
      const last = async () => { await busy; if (!gone) { gone = true; flush(); await handOver(); } return true; };
      if (!await Promise.race([last(), sleep(8000)])) log('store: stopping without the last save: the database does not answer'); // hosts kill after 10 s
      front.close(); front.closeAllConnections();
      await Promise.race([pool.end(), sleep(500)]).catch(() => {});
    },
  };
}
