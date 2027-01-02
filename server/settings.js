// Imported before anything else. On c2a, settings can come from a Daari Secret attached to the app (C2A_SYSTEM_ENV):
// the values below, under any name, count as environment variables and win over those the app was created with.
// Also keeps the last lines of the server's log for the admin app, for hosts whose log view can't be relied on.
const NAMES = ['PUBLIC_URL', 'CONTACT', 'ADMIN_HOST', 'RANKED_ADMIN_TOKEN', 'RANKED_WATCH', 'DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'BOT_HELPER_KEY', 'BOT_HELPER_KEY_SHA256', 'DATABASE_CA', 'ADSENSE_ID', 'EDGE_KEY', 'EDGE_ONLY', 'MAX_GB_PER_DAY', 'MAX_PLAYERS', 'MAX_ROOMS', 'MAX_CONNECTIONS'];
export function attachedSettings(env) {
  let all; try { all = JSON.parse(env.C2A_SYSTEM_ENV || '{}'); } catch { return {}; }
  const out = {};
  for (const b of Object.values(all?.binding || {})) if (b && typeof b === 'object') for (const n of NAMES) if (typeof b[n] === 'string' && b[n]) out[n] = b[n];
  return out;
}
Object.assign(process.env, attachedSettings(process.env));

const lines = [], KEEP = 300;
for (const k of ['log', 'warn', 'error']) {
  const real = console[k].bind(console);
  console[k] = (...a) => {
    real(...a);
    lines.push(`${new Date().toISOString()} ${a.map((x) => (x instanceof Error ? x.stack : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}`.slice(0, 1000));
    if (lines.length > KEEP) lines.splice(0, lines.length - KEEP);
  };
}
export const recentLog = () => lines.slice();
