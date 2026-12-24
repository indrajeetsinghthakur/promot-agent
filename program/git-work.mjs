// Prints the user's git work of one day, read only: node program/git-work.mjs [dd-mm-yyyy]
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The folder chosen in the window: a whole repository, or one project inside it (then only that project counts).
let saved;
try { saved = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'git-folder.json'), 'utf8')).folder; } catch { /* no choice made yet */ }
const REPO = process.env.PROMOT_GIT_FOLDER || saved || 'D:/MPPMCL-JAVA/MPPMCLJAVA';
const PER_FILE = 2200, TOTAL = 19000; // characters of diff, so the whole output stays readable in one go
const SECRET = [':(exclude,icase,glob)**/.env*', ':(exclude,icase,glob)**/*secret*', ':(exclude,icase,glob)**/*.properties',
  ':(exclude,icase,glob)**/*.{pem,key,jks,p12}', ':(exclude,icase,glob)**/*.pem', ':(exclude,icase,glob)**/*.key', ':(exclude,icase,glob)**/*.jks', ':(exclude,icase,glob)**/*.p12'];
const git = (...a) => execFileSync('git', ['--no-optional-locks', '-C', REPO, ...a], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
const mask = s => s.replace(/((?:password|passwd|pwd|secret|token|api[_-]?key|authorization)["']?\s*[=:]\s*)\S.*/gi, '$1<masked>');
let left = TOTAL;
/** Prints a diff file by file, each cut short; test files by name only (they are in the file list). */
function show(diff) {
  for (const part of diff.split(/^(?=diff --git )/m).filter(p => p.startsWith('diff --git '))) {
    const name = /^diff --git .* b\/(.*)$/m.exec(part)?.[1] ?? '';
    if (/(^|\/)src\/test\//.test(name)) continue;
    const text = mask(part.replace(/^(index|---|\+\+\+|diff --git) .*\n/gm, '')).slice(0, Math.min(PER_FILE, left));
    if (!text) { console.log('[more files changed: see the list above]'); return; }
    left -= text.length;
    console.log(`\n-- ${name}\n${text}${text.length >= PER_FILE ? '\n[cut]' : ''}`);
  }
}

const arg = process.argv[2];
const now = new Date();
const m = arg ? /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(arg) : [0, now.getDate(), now.getMonth() + 1, now.getFullYear()];
const day = m && new Date(+m[3], +m[2] - 1, +m[1]);
if (!day || day.getDate() !== +m[1] || day.getMonth() !== +m[2] - 1) { console.error('Enter the date as dd-mm-yyyy'); process.exit(1); }
const two = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const wanted = iso(day);

console.log(`DATE ${two(day.getDate())}-${two(day.getMonth() + 1)}-${day.getFullYear()}  PROJECT ${basename(REPO)}  BRANCH ${git('branch', '--show-current').trim()}`);
const author = git('config', 'user.name').trim();
const hashes = git('log', '--branches', '--no-merges', '-i', '-F', `--author=${author}`, `--since=${wanted} 00:00:00`, `--until=${wanted} 23:59:59`, '--format=%H', '--', '.').split('\n').filter(Boolean);
console.log(`\n== COMMITS OF THIS DAY: ${hashes.length}`);
for (const h of hashes) console.log(mask(git('show', '--stat=120', '--stat-count=45', '--format=commit %h | %s', h, '--', '.')));

const changed = git('diff', 'HEAD', '--name-only', '--relative', '-z', '--', '.').split('\0').filter(Boolean);
const added = git('ls-files', '--others', '--exclude-standard', '-z', '--', '.', ...SECRET).split('\0').filter(Boolean);
const that = f => { try { return iso(statSync(join(REPO, f)).mtime) === wanted; } catch { return false; } };
const files = changed.filter(that), fresh = added.filter(that);
console.log(`\n== UNCOMMITTED FILES LAST CHANGED ON THIS DAY: ${files.length + fresh.length} (all uncommitted: ${changed.length + added.length})`);
[...files.map(f => 'M ' + f), ...fresh.map(f => 'NEW ' + f)].forEach(f => console.log(f));
console.log('\n== CHANGES');
for (const h of hashes) show(git('show', '-U0', '--format=', h, '--', '.', ...SECRET));
if (files.length) show(git('diff', 'HEAD', '-U0', '--', ...files, ...SECRET));
for (const f of fresh) {
  try { git('diff', '--no-index', '-U0', '--', '/dev/null', f); } catch (e) { show(e.stdout ?? ''); } // exit code 1 means "differs"
}
