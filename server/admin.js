// The admin app: its own page and API, apart from the game site, which has no admin page, code or address.
// It listens on its own port, by default for this machine only (ADMIN_PORT, ADMIN_BIND). On hosts that give an app
// one public port, requests for ADMIN_HOST (say admin.example.com) are answered here instead. Either way it needs the admin key.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { allow, clientIp, securityHeaders } from './security.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'admin');
const FILES = { '/': ['index.html', 'text/html'], '/admin.js': ['admin.js', 'text/javascript'], '/admin.css': ['admin.css', 'text/css'] };
const RANKED = new Set(['ban', 'unban', 'void', 'unvoid', 'dismiss']);
const hostName = (req) => String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

export function createAdmin({ ranked, chatWatch, body, site, env = process.env }) {
  let publicHost = String(env.ADMIN_HOST || '').trim().toLowerCase();
  if (publicHost && ranked.adminToken.length < 20) { console.error('ADMIN_HOST is off: RANKED_ADMIN_TOKEN must have at least 20 characters'); publicHost = ''; }
  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  const hash = (s) => crypto.createHash('sha256').update(String(s)).digest();
  async function handle(req, res) {
    try {
      securityHeaders(req, res);
      res.setHeader('cache-control', 'no-store'); res.setHeader('x-robots-tag', 'noindex, nofollow');
      const pn = new URL(req.url, 'http://x').pathname, f = Object.hasOwn(FILES, pn) ? FILES[pn] : null;
      if (f && req.method === 'GET') { res.writeHead(200, { 'content-type': f[1] + '; charset=utf-8' }); return res.end(fs.readFileSync(path.join(DIR, f[0]))); }
      const [api, area, op, more] = pn.split('/').filter(Boolean);
      if (api !== 'api' || more) return json(res, 404, { error: 'not found' });
      const ip = clientIp(req);
      if (!crypto.timingSafeEqual(hash(req.headers['x-admin-token'] || ''), hash(ranked.adminToken))) {
        if (!allow('adminKey', ip)) return json(res, 429, { error: 'Too many tries. Wait a minute.' });
        return json(res, 403, { error: 'Wrong key' });
      }
      if (req.method === 'GET' && area === 'report' && !op) return json(res, 200, { site: site(), chat: chatWatch.report(), ranked: ranked.report() });
      if (req.method !== 'POST') return json(res, 404, { error: 'not found' });
      if (area === 'chat') { const r = chatWatch.admin(op, await body(req)); return json(res, r.error ? 400 : 200, r); }
      if (area === 'ranked' && RANKED.has(op)) return void await ranked.http(req, res, new URL('/api/ranked/admin/' + op, 'http://x'));
      return json(res, 404, { error: 'not found' });
    } catch (e) {
      const bad = /^(bad json|too large)$/.test(e.message) || e.code === 'ERR_INVALID_URL';
      if (!bad) console.error('admin', e);
      if (!res.headersSent) json(res, bad ? 400 : 500, { error: bad ? 'bad request' : 'server error' }); else res.end();
    }
  }
  /** True when a request on the public port is for the admin address. */
  const isAdminHost = (req) => !!publicHost && hostName(req) === publicHost;
  function listen() {
    const port = env.ADMIN_PORT === undefined || env.ADMIN_PORT === '' ? 3901 : Number(env.ADMIN_PORT);
    if (!port) return null; // ADMIN_PORT=0: off
    // Only by a local name, so a web page that points its own name at this machine gets nothing.
    const s = http.createServer((req, res) => { if (LOCAL.has(hostName(req)) || isAdminHost(req)) return handle(req, res); res.writeHead(404); res.end(); });
    s.headersTimeout = 15000; s.requestTimeout = 30000;
    s.on('error', (e) => console.error(`Admin app not started on port ${port}: ${e.code || e.message}`)); // the game goes on without it
    s.listen(port, env.ADMIN_BIND || '127.0.0.1', () => console.log(`Admin app on http://localhost:${port}`));
    return s;
  }
  return { handle, isAdminHost, listen };
}
