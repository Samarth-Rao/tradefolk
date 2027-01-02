// Does SamBot's thinking for the site on this computer: start it before you play, and it leaves by itself when no bot has
// asked for anything for a while (an open connection keeps the site's host awake). See server/helper.js.
//
//   node scripts/bot-helper.js [--site https://www.tradefolk.io] [--key-file ~/.tradefolk-helper-key] [--threads 3] [--minutes 15]
//                              [--bot my-bot.js] [--opts '{"roots":64}']
//
// It plays the same bot as the site, and the stronger Max (server/max) when the site is started with SAMBOT_MAX=3. --bot (a module with botStart, as in shared/bot.js) and --opts (more options for the
// bot) give the Max seats something stronger, but not in ranked games. The key is the site's BOT_HELPER_KEY.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createBots } from '../server/bots.js';
import { think } from '../shared/think.js';

const QUIET_MS = 45e3, ACK_MS = 250, MAX_GAMES = 1000, MAX_TEXT = 4 << 20, MAX_NOTES = 12000; // as in server/helper.js
const say = (...a) => console.log(new Date().toTimeString().slice(0, 8), ...a);
const quit = (why, code = 0) => { say(`${why}. ${answered} moves answered.`); process.exit(code); };
let answered = 0;

const { values: o } = parseArgs({ options: { site: { type: 'string', default: 'https://www.tradefolk.io' }, 'key-file': { type: 'string', default: path.join(os.homedir(), '.tradefolk-helper-key') }, threads: { type: 'string', default: '3' }, minutes: { type: 'string', default: '15' }, bot: { type: 'string' }, opts: { type: 'string' } } });
const site = new URL(o.site), local = ['localhost', '127.0.0.1', '[::1]'].includes(site.hostname);
if (site.protocol !== 'https:' && !(local && site.protocol === 'http:')) quit('The site must be https, or the key could be read on the way', 1);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), keyFile = path.resolve(o['key-file']);
if (!path.relative(fs.realpathSync(root), fs.existsSync(keyFile) ? fs.realpathSync(keyFile) : keyFile).startsWith('..')) quit('Keep the key outside the repo', 1);
let key = ''; try { key = fs.readFileSync(keyFile, 'utf8').trim(); } catch { quit(`No key in ${keyFile}`, 1); }
if (fs.statSync(keyFile).mode & 0o077) say(`Others on this computer can read ${keyFile}: chmod 600 it`);
const own = o.bot || o.opts ? { bot: o.bot && pathToFileURL(path.resolve(o.bot)).href, opts: o.opts ? JSON.parse(o.opts) : {} } : undefined;
const idleMs = Math.max(0.01, Number(o.minutes) || 15) * 60e3;

// Each thread is run as on the server, but what it can't answer stays unanswered: the site has its own bot for that.
const none = () => ({ act: null, done: true });
const lanes = Array.from({ length: Math.min(4, Math.max(1, Number(o.threads) || 3)) }, () => ({ games: 0, bots: createBots({ botStart: none, think, isSam: () => true, off: false, idleMs: 864e5, own, keep: true, memory: { maxOldGenerationSizeMb: 1024 } }) }));
const games = new Map(); // id -> { lane, board }. A game stays with one thread, which remembers what was played in it
const open = new Set();  // questions being thought about
let asked = Date.now();

function gameOf(id) {
  let g = games.get(id); if (g) return g;
  g = { lane: lanes.reduce((a, b) => (b.games < a.games ? b : a)), board: null }; g.lane.games++; games.set(id, g);
  if (games.size > MAX_GAMES) { const [old, x] = games.entries().next().value; games.delete(old); x.lane.games--; }
  return g;
}
function onMessage(m) {
  if (m.bye) quit(`The site hung up: ${m.bye}`);
  if (m.cancel) return void open.delete(m.cancel);
  asked = Date.now();
  const g = gameOf(m.game); if (m.board) g.board = m.board;
  open.add(m.id);
  const ack = setTimeout(() => post({ id: m.id, ack: true }), ACK_MS); // most answers are quicker than this
  const end = () => { clearTimeout(ack); open.delete(m.id); };
  const view = { ...m.view, board: g.board };
  g.lane.bots.ask(() => view, m.p, m.level, m.opts, () => open.has(m.id), (act, mem) => { end(); if (act) answered++; post({ id: m.id, act: act ?? null, ...(mem && JSON.stringify(mem).length <= MAX_NOTES && { mem }) }); }, end, undefined, m.notes);
}

const web = site.protocol === 'https:' ? https : http, agent = new web.Agent({ keepAlive: true });
const ask = (method, what, headers = {}) => web.request(new URL(`/api/bot-helper/${what}`, site), { method, agent: method === 'POST' ? agent : undefined, headers: { 'x-helper-key': key, ...headers } });
function post(x, again = true) {
  const text = JSON.stringify(x), r = ask('POST', 'answer', { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
  r.setTimeout(5000, () => r.destroy(new Error('no reply')));
  r.on('response', (res) => { res.resume(); if (res.statusCode !== 200) say(`an answer was refused (${res.statusCode})`); });
  r.on('error', () => { if (again) post(x, false); }); // a kept connection may just have been closed
  r.end(text);
}

let wait = 1000;
function connect() {
  let over = false, quiet = null;
  const r = ask('GET', 'questions', { accept: 'text/event-stream' });
  const again = (why) => {
    if (over) return; over = true; clearTimeout(quiet); r.destroy(); open.clear();
    say(`${why}, trying again in ${wait / 1000} s`); setTimeout(connect, wait); wait = Math.min(wait * 2, 30e3);
  };
  const heard = () => { clearTimeout(quiet); quiet = setTimeout(() => again('The site went silent'), QUIET_MS); };
  heard();
  r.on('error', (e) => again(`No connection (${e.code || e.message})`));
  r.on('response', (res) => {
    res.on('error', () => again('Connection lost'));
    if (res.statusCode === 404) quit('The site does not take this key, or has no helper switched on', 1);
    if (res.statusCode !== 200) { res.resume(); return again(`The site said ${res.statusCode}`); }
    say(`Connected to ${site.host}${own ? ', with a bot of your own for Max' : ''}`); wait = 1000;
    let text = ''; res.setEncoding('utf8');
    res.on('data', (d) => {
      heard(); text += d;
      if (text.length > MAX_TEXT) return again('Too much at once');
      const parts = text.split('\n\n'); text = parts.pop();
      for (const part of parts) if (part.startsWith('data: ')) { try { onMessage(JSON.parse(part.slice(6))); } catch (e) { say('A question could not be read:', e.message); } }
    });
    res.on('close', () => again('Connection lost'));
  });
  r.end();
}
setInterval(() => { if (!open.size && Date.now() - asked > idleMs) quit(`No questions for ${o.minutes} minutes, leaving so that the site can sleep`); }, Math.min(5000, idleMs / 2));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => quit('Stopped'));
connect();
