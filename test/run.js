// Runs every test file side by side, prints each one's output as it finishes, then lists all failures.
// TEST_JOBS sets how many run at once (default: all cores but two).
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const tests = (sub) => fs.existsSync(path.join(dir, sub)) ? fs.readdirSync(path.join(dir, sub)).filter((f) => f.endsWith('.test.js')).sort().map((f) => path.join(sub, f)) : [];
// The bot-game sim (slowest, so it starts first), then every *.test.js in mods/ and here.
const files = ['sim.js', ...tests('mods'), ...tests('.')];
const width = Math.max(1, Number(process.env.TEST_JOBS) || os.availableParallelism() - 2);
const failed = [];
const t0 = Date.now();

function runOne(f) {
  return new Promise((resolve) => {
    const start = Date.now(), out = [];
    const child = spawn(process.execPath, [path.join(dir, f)], { env: { ADMIN_PORT: '0', ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => out.push(d));
    child.on('error', (e) => out.push(Buffer.from(String(e.stack || e) + '\n')));
    child.on('close', (code, signal) => {
      const ok = code === 0;
      if (!ok) failed.push(f);
      process.stdout.write(`${ok ? 'ok  ' : 'FAIL'} ${f} (${((Date.now() - start) / 1000).toFixed(1)}s${signal ? ', ' + signal : ''})\n`);
      process.stdout.write(Buffer.concat(out));
      resolve();
    });
  });
}

const queue = files.slice();
await Promise.all(Array.from({ length: Math.min(width, queue.length) }, async () => { while (queue.length) await runOne(queue.shift()); }));
const secs = ((Date.now() - t0) / 1000).toFixed(1);
if (failed.length) {
  for (const f of failed) console.error(`FAILED: ${f}`);
  console.error(`${failed.length} of ${files.length} test files failed (${secs}s)`);
  process.exit(1);
}
console.log(`ALL OK (${files.length} files, ${secs}s)`);
