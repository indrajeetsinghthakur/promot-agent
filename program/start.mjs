// Starts Promot Agent (fill.mjs) without a console: closing a black window, or Ctrl+C in one, cannot end it.
// This starter waits only until the window is open, or shows why it did not open.
import { spawn } from 'node:child_process';
import { openSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LOG = join(tmpdir(), 'promot-agent.log');
const log = openSync(LOG, 'a');
const before = statSync(LOG).size;
console.log('Opening Promot Agent...');
const p = spawn(process.execPath, [fileURLToPath(new URL('./fill.mjs', import.meta.url))], { detached: true, stdio: ['ignore', log, log, 'ipc'] });
const fail = text => { console.log(`\n${text}`); process.exit(1); };
let url = '';
p.on('message', m => {
  if (m.url) url = m.url;
  if (m.seen) { p.disconnect(); p.unref(); process.exit(0); }
});
p.on('error', e => fail(`Promot Agent did not start: ${e.message}`));
p.on('exit', () => fail(`Promot Agent did not start.\n${readFileSync(LOG).subarray(before).toString('utf8').trim()}`));
setTimeout(() => fail(url ? `The window did not open. Open this address in your browser within 5 minutes:\n${url}` : 'Promot Agent is not answering.'), 20000);
