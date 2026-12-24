// Fills one ProMoT Timesheet entry at a time in the browser the user chose. No packages needed (Node 22+).
// The user logs in themselves, and nothing is saved until they answer yes.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, normalize } from 'node:path';
import { request as http } from 'node:http';
import { request as https } from 'node:https';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Back, Quit, startUi } from './ui.mjs';

const PORTAL = 'https://promot.mp.gov.in';
const testUrl = process.env.PROMOT_TEST_URL;
if (testUrl && !/^http:\/\/127\.0\.0\.1:\d+$/.test(testUrl)) throw new Error('PROMOT_TEST_URL can only be 127.0.0.1');
const BASE = testUrl || PORTAL;
const ENTRIES = process.env.PROMOT_TEST_ENTRIES || join(dirname(fileURLToPath(import.meta.url)), '..', 'entries.md');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// entries.md is the user's own record and not in git: a new copy of the program starts with an empty one.
if (!existsSync(ENTRIES)) writeFileSync(ENTRIES, `# Portal entries

Status: \`Pending\`, \`Confirm date\` (give the date first) or \`Submitted\`. Do not put passwords or OTPs in this file.

| # | Date | Task | Action | Remark | Status |
|---|---|---|---|---|---|
`);
const LOGIN_MINUTES = 10;

class Stop extends Error {}
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- questions ----------
const rl = createInterface({ input: process.stdin });
const lines = [];
let waiting = null;
let inputClosed = false;
rl.on('line', l => { if (waiting) { const w = waiting; waiting = null; w(l); } else lines.push(l); });
rl.on('close', () => { inputClosed = true; if (waiting) waiting(null); });
async function ask(question) {
  process.stdout.write(question + ' ');
  const answer = lines.length ? lines.shift() : inputClosed ? null : await new Promise(r => { waiting = r; });
  if (answer === null) throw new Stop('Stopped. Nothing was saved without your yes.');
  return answer.trim();
}
// ---------- the window (ui.mjs); without it, with --console, the same questions come in the terminal ----------
let ui = null;
const STEPS = ['Entry', 'Log in', 'Task', 'Details', 'Check and save'], TASK_STEPS = ['Log in', 'New task'];
const useUi = testUrl ? !!process.env.PROMOT_TEST_UI : !process.argv.includes('--console');
const tell = text => { ui ? ui.say(text) : console.log(text); };
/** How something ended: in the window it stays on the start screen. */
const result = (kind, text) => { tell(text); ui?.notice(kind, text.trim()); };
/** The name of a choice of the start screen: a letter in the terminal, a button in the window. */
const way = k => ui ? { A: '"Describe in your own words"', G: '"Create from git"', N: '"Fill in the form yourself"', L: '"LLM" (at the top)' }[k] : k;
const isYes = a => /^(haan|han|ha|h|yes|y)$/i.test(a);
async function yesNo(question, show = {}) {
  if (ui) return await ui.ask({ type: 'yesno', title: question, ...show }) === true;
  return isYes(await ask(`${question} (yes/no):`));
}
/** A form in the window. Each field has check(text), which gives { value } or { error }; all(values) can add errors. */
async function askForm(title, fields, { all, ...show } = {}) {
  for (let shown = fields; ;) {
    const got = await ui.ask({ type: 'form', title, ...show, fields: shown.map(({ check, ...f }) => f) }) ?? {};
    const checked = Object.fromEntries(fields.map(f => [f.key, f.check(String(got[f.key] ?? '').trim())]));
    const values = Object.fromEntries(fields.map(f => [f.key, checked[f.key].value]));
    const more = fields.some(f => checked[f.key].error) ? {} : all?.(values) ?? {};
    shown = fields.map(f => ({ ...f, value: String(got[f.key] ?? ''), error: checked[f.key].error ?? more[f.key] }));
    if (!shown.some(f => f.error)) return values;
  }
}
const CHECK = {
  text: limit => v => { const t = oneLine(v); return !t ? { error: 'This is required.' } : t.length > limit ? { error: `This has ${t.length} characters. The limit is ${limit}.` } : { value: t }; },
  day: v => portalDate(v) ? { value: portalDate(v) } : { error: 'Choose a valid date.' },
  one: options => v => options.includes(v) ? { value: v } : { error: 'Choose one.' },
  dayHours: v => { const h = Number(v.replace(',', '.')); return v && h >= 0.5 && h <= 8 && Number.isInteger(h * 2) ? { value: h.toFixed(2) } : { error: 'Enter 0.5 to 8, in half-hour steps (for example 7.5).' }; },
  taskHours: v => /^[1-9]\d{0,2}$/.test(v) ? { value: v } : { error: 'Enter whole hours, 1 to 999.' },
};
async function choose(question, options, fallback, show) {
  if (ui) {
    for (;;) {
      const labels = show.labels ?? options;
      const v = await ui.ask({ type: 'choice', ...show, labels: undefined, details: undefined, value: fallback,
        options: options.map((value, i) => ({ value, label: labels[i], detail: show.details?.[i] })).filter(o => !show.tabs?.some(t => t.value === o.value)) });
      if (options.includes(v)) return v;
    }
  }
  for (;;) {
    const a = await ask(question);
    if (!a && fallback) return fallback;
    const hit = options.find((o, i) => o.toLowerCase() === a.toLowerCase() || String(i + 1) === a);
    if (hit) return hit;
    tell('  Not understood. Enter a number or name: ' + options.map((o, i) => `${i + 1}=${o}`).join(', '));
  }
}

// ---------- entries.md ----------
function readEntries() {
  return readFileSync(ENTRIES, 'utf8').split(/\r?\n/).map((line, at) => ({ line, at }))
    .filter(x => /^\|\s*\d+\s*\|/.test(x.line))
    .map(x => {
      const c = x.line.split('|').slice(1, -1).map(s => s.trim());
      return { no: Number(c[0]), date: c[1], task: c[2], action: c[3], remark: c[4], status: c[5] };
    });
}
function setStatus(no, status) {
  const text = readFileSync(ENTRIES, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const out = text.split(/\r?\n/).map(l => new RegExp(`^\\|\\s*${no}\\s*\\|`).test(l)
    ? l.replace(/\|[^|]*\|\s*$/, `| ${status} |`) : l);
  writeFileSync(ENTRIES, out.join(eol));
}
function setText(no, e) {
  const text = readFileSync(ENTRIES, 'utf8');
  const clean = v => v.replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
  writeFileSync(ENTRIES, text.split('\n').map(l => {
    if (!new RegExp(`^\\|\\s*${no}\\s*\\|`).test(l)) return l;
    const c = l.split('|');
    [c[3], c[4], c[5]] = [e.task, e.action, e.remark].map(v => ` ${clean(v)} `);
    return c.join('|');
  }).join('\n'));
}
function addEntry(e) {
  const text = readFileSync(ENTRIES, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const clean = s => s.replace(/\|/g, '/').trim();
  const no = Math.max(0, ...readEntries().map(x => x.no)) + 1;
  const row = `| ${no} | ${e.date} | ${clean(e.task)} | ${clean(e.action)} | ${clean(e.remark)} | Pending |`;
  writeFileSync(ENTRIES, text.replace(/\s*$/, '') + eol + row + eol);
  return { ...e, task: clean(e.task), action: clean(e.action), remark: clean(e.remark), no, status: 'Pending' };
}
/** "22-12-2026" or "22/12/2026" to "22/12/2026"; null when it is not a real date. */
function portalDate(s) {
  const m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s.trim());
  if (!m) return null;
  const d = new Date(+m[3], +m[2] - 1, +m[1]);
  if (d.getDate() !== +m[1] || d.getMonth() !== +m[2] - 1) return null;
  return `${m[1].padStart(2, '0')}/${m[2].padStart(2, '0')}/${m[3]}`;
}

// ---------- browser: the user's choice, kept in browser.json ----------
let edge, profile, socket, callId = 0;
const calls = new Map();
// Only browsers with the DevTools protocol can be filled by a program. Firefox has none.
const BROWSERS = {
  edge: { name: 'Microsoft Edge', path: ['Microsoft', 'Edge', 'Application', 'msedge.exe'] },
  chrome: { name: 'Google Chrome', path: ['Google', 'Chrome', 'Application', 'chrome.exe'] },
  brave: { name: 'Brave', path: ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'] },
  vivaldi: { name: 'Vivaldi', path: ['Vivaldi', 'Application', 'vivaldi.exe'] },
};
const browserExe = id => [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
  .map(p => join(p, ...BROWSERS[id].path)).find(existsSync);
const installed = Object.keys(BROWSERS).filter(browserExe);
const BROWSER_FILE = testUrl ? process.env.PROMOT_TEST_LLM && join(dirname(process.env.PROMOT_TEST_LLM), 'browser.json') : join(ROOT, 'browser.json');
let browserId = installed[0];
try { const c = JSON.parse(readFileSync(BROWSER_FILE, 'utf8')); if (installed.includes(c.browser)) browserId = c.browser; } catch { /* no choice made yet */ }
const browserName = () => BROWSERS[browserId]?.name ?? 'No browser';
const NO_BROWSER = 'No usable browser was found. Install Microsoft Edge, Google Chrome, Brave or Vivaldi.';
async function chooseBrowser() {
  if (!installed.length) return result('bad', NO_BROWSER);
  if (!ui) tell(`\nWhich browser should open the portal? Now: ${browserName()}\n` + installed.map((id, i) => `  ${i + 1}. ${BROWSERS[id].name}`).join('\n'));
  const id = await choose(`Number (Enter = ${browserName()}):`, installed, browserId, { title: 'Which browser should open the portal?', best: 'In use now',
    text: `Installed on this computer.${edge ? ' If you change it now, the open portal window closes and you log in again.' : ''} Firefox cannot be used: it does not let a program fill in forms this way.`,
    labels: installed.map(b => BROWSERS[b].name) });
  if (id === browserId) return;
  await closeBrowser();
  browserId = id;
  writeFileSync(BROWSER_FILE, JSON.stringify({ browser: id }) + '\n');
  result('ok', `The portal now opens in ${browserName()}.`);
}
async function openBrowser() {
  const exe = browserId && browserExe(browserId);
  if (!exe) throw new Stop(NO_BROWSER);
  // A new empty profile each time, deleted at the end: no login or password stays on disk.
  profile = mkdtempSync(join(tmpdir(), 'promot-browser-'));
  const args = [`--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
    '--disable-sync', '--start-maximized',
    // A browser stops drawing a page that another window covers. The portal's lists and popups then never finish closing.
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
    '--disable-features=CalculateNativeWinOcclusion'];
  if (testUrl) args.push('--headless=new');
  edge = spawn(exe, [...args, BASE], { stdio: 'ignore' });
  const portFile = join(profile, 'DevToolsActivePort');
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(500);
    try {
      const port = readFileSync(portFile, 'utf8').split('\n')[0].trim();
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find(t => t.type === 'page' && t.url.startsWith(BASE));
    } catch { /* still starting */ }
  }
  if (!target) throw new Stop(`The portal did not open in ${browserName()}. Check your internet connection and try again.`);
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, no) => { socket.onopen = ok; socket.onerror = () => no(new Stop(`Could not connect to ${browserName()}.`)); });
  socket.onmessage = m => {
    const r = JSON.parse(m.data);
    const c = calls.get(r.id);
    if (c) { calls.delete(r.id); r.error ? c.no(new Error(r.error.message)) : c.ok(r.result); }
  };
  socket.onclose = () => { for (const c of calls.values()) c.no(new Stop('The portal window was closed.')); calls.clear(); };
  await send('Emulation.setFocusEmulationEnabled', { enabled: true }); // the same for a minimised window
}
function send(method, params = {}) {
  if (socket.readyState !== WebSocket.OPEN) return Promise.reject(new Stop('The portal window was closed.'));
  return new Promise((ok, no) => { calls.set(++callId, { ok, no }); socket.send(JSON.stringify({ id: callId, method, params })); });
}
async function page(fn, ...args) {
  const r = await send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
/** Waits until fn returns something truthy on the page; errors while a page loads are ignored. */
async function until(what, seconds, fn, ...args) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    if (ui?.closed) throw new Quit();
    if (ui?.stopped) throw new Back();
    try { const v = await page(fn, ...args); if (v) return v; } catch (e) { if (e instanceof Stop) throw e; }
    await sleep(400);
  }
  throw new Stop(`${what} was not found. The portal is slow or its form has changed.`);
}
async function closeBrowser() {
  try { if (socket?.readyState === WebSocket.OPEN) await Promise.race([send('Browser.close'), sleep(3000)]); } catch { /* already closed */ }
  if (edge && edge.exitCode === null) { await sleep(1000); if (edge.exitCode === null) edge.kill(); }
  for (let i = 0; profile && i < 10; i++) {
    try { rmSync(profile, { recursive: true, force: true }); break; } catch { await sleep(700); }
  }
  edge = profile = socket = null;
}

// ---------- portal ----------
async function checkPortal() {
  const at = await page(() => ({ origin: location.origin, path: location.pathname }));
  if (at.origin !== BASE) throw new Stop('The browser left the portal.');
  if (at.path === '/login') throw new Stop('The portal session has ended. Start again and log in.');
}
async function openTaskList() {
  await page(u => { location.href = u; }, BASE + '/AssignedTaskList');
  return readTaskList();
}
/** The number of a sprint: "80 [Name]", "80 - Name (Sprint 80)" or "Name (Sprint 80)". */
const sprintNo = t => Number(/^\s*(\d+)\b/.exec(t)?.[1] ?? /Sprint\s*(\d+)/i.exec(t)?.[1] ?? 0);
/** Reads the list on the page. With a sprint number it waits until every row is of that sprint (and project). */
async function readTaskList(only = 0, project = '') {
  const tasks = await until(only ? `Tasks of sprint ${only}` : 'Task list', only ? 40 : 60, (only, project) => {
    if (location.pathname === '/login') return [];
    if (location.pathname !== '/AssignedTaskList') return null;
    const buttons = [...document.querySelectorAll('main button')].filter(b => b.textContent.includes('post_add'));
    if (!buttons.length && only) {
      const old = [...document.querySelectorAll('main tbody tr,main mat-row')].filter(r => r.children.length > 5);
      if (old.length) return old.every(r => new RegExp(`^${only}\\b`).test(r.children[2].innerText.trim())) ? 'closed' : null;
    }
    if (!buttons.length) { // "0 of 0" also shows while the list loads: believe it after 6 seconds
      if (!/\b0 of 0\b/.test(document.querySelector('main')?.innerText ?? '')) return null;
      window.promotEmptySince ??= Date.now();
      return Date.now() - window.promotEmptySince > 6000 ? [] : null;
    }
    const total = Number(/ of (\d+)/.exec(document.querySelector('main mat-paginator')?.innerText ?? '')?.[1] ?? 0);
    if (total > buttons.length && !window.promotAllRows) { // show more rows than the first page
      const size = document.querySelector('main mat-paginator mat-select');
      (size?.querySelector('.mat-mdc-select-trigger,.mat-select-trigger') || size)?.click();
      window.promotAllRows = true;
      setTimeout(() => [...document.querySelectorAll('mat-option')].pop()?.click(), 500);
      return null;
    }
    if (window.promotAllRows && document.querySelector('mat-option')) return null;
    const list = buttons.map((b, at) => {
      const row = b.closest('tr,mat-row,[role=row]');
      const head = [...row.closest('table,mat-table').querySelectorAll('th,mat-header-cell')].map(h => h.innerText.trim().toLowerCase());
      const cells = [...row.children].map(c => c.innerText.trim().replace(/\s+/g, ' '));
      const cell = name => cells[head.findIndex(h => h.startsWith(name))] ?? '';
      return { at, name: cell('task name'), plan: cell('task plan'), hours: cell('hours'), status: cell('resource status'), sprint: cell('sprint no'), sprintDates: cell('sprint start'), project: cell('project') };
    });
    return only && !list.every(t => new RegExp(`^${only}\\b`).test(t.sprint) && (!project || t.project === project)) ? null : list; // the old rows stay until the new ones come
  }, only, project);
  await checkPortal();
  if (tasks === 'closed') throw new Stop(`The portal shows your tasks of sprint ${only}, but no button to fill them. That sprint seems to be closed.`);
  if (tasks.some(t => !t.name)) throw new Stop('The format of the task list has changed.');
  return tasks;
}
/** The tasks of the sprint before the current one, with the portal's own filter above the list. */
async function openPreviousSprint(mine) {
  const now = await openTaskList();
  const project = await page(MARK, 'Project'), sprint = await page(MARK, 'Sprint');
  if (!sprint) throw new Stop('The Sprint filter was not found above the task list.');
  if (project) { // the sprints come with the project
    const names = await optionsOf('main [data-promot="Project"]', 'Project Name');
    if (!names.includes(mine)) mine = await askProject(names, now[0]?.project);
    await pickFrom('main [data-promot="Project"]', mine);
    await sleep(testUrl ? 300 : 1500);
  }
  const sprints = await optionsOf('main [data-promot="Sprint"]', 'Sprint');
  const wanted = previousOf(sprints, currentSprint(ofProject(now, mine)) || Math.max(...sprints.map(sprintNo)));
  if (!wanted) throw new Stop('The portal shows no sprint before the current one.');
  await pickFrom('main [data-promot="Sprint"]', wanted);
  await page(() => {
    window.promotEmptySince = undefined;
    const b = [...document.querySelectorAll('main button')].find(x => x.innerText.trim() === 'Search');
    if (!b) throw new Error('The Search button was not found');
    b.click();
  });
  const list = await readTaskList(sprintNo(wanted), mine);
  // The page fills in the dates of the chosen sprint; a user without a task there has no other place for them.
  const shown = await page(() => ['Start', 'End'].map(w => [...document.querySelectorAll('main input')].find(i => new RegExp(`^\\s*Sprint ${w} Date`).test([...(i.labels ?? [])].map(l => l.textContent)[0] ?? i.closest('mat-form-field')?.textContent ?? ''))?.value ?? '').join(' '));
  return Object.assign(list, { sprint: sprintNo(wanted), project: mine, dates: twoDates(shown) ?? twoDates(list[0]?.sprintDates) });
}
/** [start, end] out of a text, as dd-mm-yyyy; null without two dates in the right order. */
function twoDates(text) {
  const d = text?.match(/\d\d\/\d\d\/\d{4}/g) ?? [];
  return d.length === 2 && sortable(d[0]) <= sortable(d[1]) ? d.map(x => x.replaceAll('/', '-')) : null;
}
/** The dates of the current sprint: written on the Task Board, else in the task list. */
async function boardDates(tasks) {
  const t = await page(() => document.querySelector('main').innerText);
  return twoDates(['Start', 'End'].map(w => new RegExp(`Sprint ${w} Date\\s*:?\\s*(\\d\\d/\\d\\d/\\d{4})`).exec(t)?.[1]).join(' '))
    ?? twoDates(tasks.find(x => sprintNo(x.sprint) === currentSprint(tasks))?.sprintDates);
}
const ofProject = (tasks, project) => project ? tasks.filter(t => !t.project || t.project === project) : tasks;
/** One project needs no question. */
async function askProject(names, usual, show = {}) {
  if (names.length === 1) return names[0];
  if (!ui) tell('\nProject:\n' + names.map((n, i) => `  ${i + 1}. ${n}`).join('\n'));
  const best = names.indexOf(usual) + 1;
  return names[Number(await choose(`Which project?${best ? ` (Enter = ${usual})` : ''}:`, names.map((_, i) => String(i + 1)), best ? String(best) : undefined,
    { title: 'Which project?', label: 'Project', labels: names, best: 'Already selected', ...show })) - 1];
}
const previousOf = (sprints, current) => sprints.filter(s => sprintNo(s) && sprintNo(s) < current).sort((a, b) => sprintNo(b) - sprintNo(a))[0];
/** Today's sprint by the dates in the list, else the newest in it. */
function currentSprint(tasks) {
  const day = sortable(portalDate(today()));
  const now = tasks.find(t => { const [a, b] = t.sprintDates.match(/\d\d\/\d\d\/\d{4}/g) ?? []; return a && b && sortable(a) <= day && day <= sortable(b); });
  return now ? sprintNo(now.sprint) : Math.max(0, ...tasks.map(t => sprintNo(t.sprint)));
}
const tasksOf = (sprint, project) => sprint === 'Previous' ? openPreviousSprint(project) : openTaskList();
async function openTimesheet(index, name) {
  await page((i, n) => {
    const b = [...document.querySelectorAll('main button')].filter(x => x.textContent.includes('post_add'))[i];
    const row = b?.closest('tr,mat-row,[role=row]').innerText.replace(/\s+/g, ' ') ?? '';
    if (!row.includes(n)) throw new Error('The task list has changed');
    b.click();
  }, index, name);
  await until('Timesheet form', 60, n => {
    const t = document.querySelector('[formcontrolname="ddlTask"],[name="ddlTask"]');
    return t && t.innerText.replace(/\s+/g, ' ').includes(n) && !!document.querySelector('[formcontrolname="txtTaskDetail"],[name="txtTaskDetail"]');
  }, name);
  await sleep(testUrl ? 300 : 3000); // the list of saved entries loads after the form
}
const readForm = () => page(() => {
  const q = n => document.querySelector(`[formcontrolname="${n}"],[name="${n}"]`);
  const text = n => q(n)?.innerText.trim().replace(/\s+/g, ' ') ?? '';
  const work = document.querySelector('main input[type=radio]:checked')?.value ?? '';
  return { task: text('ddlTask'), date: q('txtTaskDate')?.value ?? '', hours: text('ddlUH'), workFrom: work === 'Both' ? 'Hybrid' : work,
    action: q('txtTaskDetail')?.value ?? '', status: text('ddlTaskStatus'), remark: q('txtTaskStatusRemark')?.value ?? '' };
});
const savedOn = date => page(d => [...document.querySelectorAll('main tr,main mat-row')]
  .filter(r => r.children[1]?.innerText.trim() === d).map(r => r.innerText.trim().replace(/\s+/g, ' ')), date);

async function pickDate(date) {
  if ((await readForm()).date === date) return;
  await page(() => {
    let box = document.querySelector('[formcontrolname="txtTaskDate"],[name="txtTaskDate"]');
    while (box && !box.querySelector?.('button')) box = box.parentElement;
    box.querySelector('button').click();
  });
  await pickDay(date);
  if ((await readForm()).date !== date) throw new Stop(`The date ${date} could not be set.`);
}
/** Clicks a day in the calendar that is open. */
async function pickDay(date) {
  const [d, m, y] = date.split('/').map(Number);
  await until('Calendar', 10, () => !!document.querySelector('mat-calendar'));
  const month = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1];
  for (let i = 0; i < 24; i++) {
    const r = await page((label, wanted) => {
      const c = document.querySelector('mat-calendar');
      const day = [...c.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === label);
      if (day) {
        if (day.disabled || day.getAttribute('aria-disabled') === 'true') return 'disabled';
        day.click();
        return 'picked';
      }
      const shown = [...c.querySelectorAll('button')].map(b => Date.parse(b.getAttribute('aria-label'))).find(t => !Number.isNaN(t));
      const move = c.querySelector(`button[aria-label="${wanted < shown ? 'Previous' : 'Next'} month"]`);
      if (!move || move.disabled) return 'disabled';
      move.click();
      return 'moved';
    }, `${d} ${month} ${y}`, new Date(y, m - 1, d).getTime());
    if (r === 'disabled') throw new Stop(`The portal does not accept ${date} (closed in the calendar).`);
    if (r === 'picked') break;
    await sleep(400);
  }
  await sleep(400);
}
const at = (scope, f) => `${scope} [formcontrolname="${f}"],${scope} [name="${f}"]`;
const pickOption = (field, value, scope = 'main') => pickFrom(at(scope, field), value);
/** Marks a filter of the page as data-promot. By name, text or label; else at the place where it was, because the portal builds its lists anew. */
const MARK = what => {
  const all = [...document.querySelectorAll('main mat-select')], places = window.promotPlaces ??= {}, place = location.pathname + what;
  const label = new RegExp(`^\\s*${what}( Name| List)?\\s*\\*?\\s*$`);
  const s = all.find(x => ['formcontrolname', 'name'].some(n => x.getAttribute(n)?.startsWith('ddl' + what)))
    ?? all.find(x => new RegExp('^Select ' + what).test(x.innerText.trim()))
    ?? all.find(x => [x.closest('mat-form-field')?.querySelector('label,mat-label'), ...(x.getAttribute('aria-labelledby') ?? '').split(/\s+/).map(id => document.getElementById(id))].some(l => label.test(l?.textContent ?? '')))
    ?? all.find(x => new RegExp(`^\\s*${what} List`).test(x.closest('mat-form-field')?.parentElement.textContent ?? ''))
    ?? (all.length === places[place]?.of ? all[places[place].at] : undefined);
  document.querySelectorAll(`[data-promot="${what}"]`).forEach(x => x.removeAttribute('data-promot'));
  if (!s) return false;
  s.setAttribute('data-promot', what);
  places[place] = { at: all.indexOf(s), of: all.length };
  return true;
};
/** Opens a dropdown. Looks for it each time and waits for it: the portal takes it away while it loads. */
async function openDropdown(selector, label) {
  const what = /data-promot="(\w+)"/.exec(selector)?.[1];
  await until(`The portal's list "${label}"`, testUrl ? 6 : 20, `(async (f, what) => {
    if (what && !(${MARK})(what)) return false;
    const s = document.querySelector(f);
    if (!s) return false;
    (s.querySelector('.mat-mdc-select-trigger,.mat-select-trigger') || s).click();
    return true;
  })`, selector, what ?? '');
}
async function pickFrom(selector, value, label = value) {
  await openDropdown(selector, label);
  await until(`Option ${value}`, 10, v => {
    const o = [...document.querySelectorAll('mat-option')].find(x => x.innerText.trim() === v);
    if (o) o.click();
    return !!o;
  }, value);
  await until('', 10, () => !document.querySelector('mat-option')).catch(e => {
    throw e instanceof Stop && socket.readyState === WebSocket.OPEN ? new Stop(`The portal's list did not close after choosing "${value}". Nothing was saved. Keep the portal window visible and try again.`) : e;
  });
}
const typeInto = (field, value, scope = 'main') => page((f, v) => {
  const e = document.querySelector(f);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set.call(e, v);
  for (const t of ['input', 'change', 'blur']) e.dispatchEvent(new Event(t, { bubbles: true }));
}, at(scope, field), value);

let saveClicked = false; // since the entry was started
async function saveForm(want) {
  saveClicked = true;
  await page(() => {
    const b = [...document.querySelectorAll('main button[type=submit]')].find(x => x.innerText.trim() === 'Save');
    if (!b) throw new Error('The Save button was not found');
    b.click();
  });
  const popup = await until('Save popup', 20, () => [...document.querySelectorAll('[role=dialog]')].map(d => d.innerText).find(t => t.trim()));
  // The portal repeats what it is about to save: the last check that it took the right date and hours.
  const ok = /save timesheet/i.test(popup) && popup.includes(want.date) && popup.includes(want.hours);
  await page(name => {
    const b = [...document.querySelectorAll('[role=dialog] button')].find(x => x.innerText.trim() === name);
    if (!b && name === 'Save') throw new Error('The Save button of the popup was not found');
    b?.click();
  }, ok ? 'Save' : 'Cancel');
  if (!ok) throw new Stop('The popup of the portal did not match the form, so nothing was saved: ' + popup.replace(/\s+/g, ' '));
  try {
    return await until('Answer from the portal', 40, d => {
      const t = [...document.querySelectorAll('[role=dialog]')].map(x => x.innerText.replace(/\s+/g, ' ').trim()).find(x => x && !/are you sure/i.test(x));
      if (!t) return null;
      return { saved: /saved successfully/i.test(t) && t.includes(d), text: t };
    }, want.date);
  } catch (e) {
    return { unclear: true, text: e.message };
  }
}

// ---------- new task ----------
const FORM = '[role=dialog]';
const TASK_LIMIT = 250;
// The role decides the Task Type (names as in the portal's list).
const TASK_TYPES = { Developer: 'Development', Tester: 'Testing', BA: 'Requirement Gathering' };
const NO_TYPE = 'Leave empty'; // the Task Type is optional
const typeShown = t => !t || /^select\b/i.test(t) ? 'Not set' : t;
const formOpen = () => [...document.querySelectorAll('[role=dialog]')].some(d => /New Task/.test(d.innerText)
  && d.querySelector('[formcontrolname="txtTaskName"],[name="txtTaskName"]'));
/** The project filter of the Task Board: the New Task form has no project of its own. */
async function boardProject() {
  if (!await page(MARK, 'Project')) return { now: '', fixed: true };
  return page(() => { const s = document.querySelector('[data-promot="Project"]'); return { now: s?.innerText.trim().replace(/\s+/g, ' ') ?? '', fixed: s?.getAttribute('aria-disabled') === 'true' }; });
}
/** Sets the project of the board and returns it. Asks only when there is more than one. */
async function pickProject(wanted, usual) {
  const { now, fixed } = await boardProject();
  if (fixed) return now;
  const names = await optionsOf('main [data-promot="Project"]', 'Project');
  const project = names.includes(wanted) ? wanted : await askProject(names, usual || now, { title: 'New task: Project', text: 'You have more than one project. Choose it first, then the module.' });
  if (project === now) return now;
  await pickFrom('main [data-promot="Project"]', project);
  // Sprint and cards of the new project load by themselves: wait until the board stops changing.
  let last = '', still = 0;
  for (let i = 0; i < 40 && still < (testUrl ? 2 : 6); i++) {
    await sleep(500);
    const text = await page(() => document.querySelector('main').innerText);
    still = text === last ? still + 1 : 0;
    last = text;
  }
  if ((await boardProject()).now !== project) throw new Stop(`The project ${project} could not be chosen on the Task Board. The task was not created.`);
  return project;
}
/** Opens Task Board and its New Task form. A "+" that opens something else is closed again; nothing is saved. */
async function openNewTask(wanted, usual) {
  await until('Task Board menu', 30, () => {
    const item = [...document.querySelectorAll('mat-list-item')].find(e => /Task Board$/.test(e.textContent.trim()));
    item?.click();
    return !!item;
  });
  await until('Task Board', 60, () => location.pathname === '/TaskBoard' && [...document.querySelectorAll('main a')].some(a => a.textContent.includes('add_box')));
  await sleep(testUrl ? 200 : 1500);
  const project = await pickProject(wanted, usual);
  // The activity cards load a few seconds after the page. Without any card there is only the wait.
  await until('Cards', testUrl ? 2 : 15, () => [...document.querySelectorAll('main a')].filter(a => a.textContent.includes('add_box')).length > 2)
    .catch(e => { if (!/^Cards/.test(e.message)) throw e; });
  await sleep(testUrl ? 200 : 1500);
  // Seen on 23-12-2026: 0 = sprint, 1 = To do, 2 and on = activity cards, whose "+" opens New Task.
  const count = await page(() => [...document.querySelectorAll('main a')].filter(a => a.textContent.includes('add_box')).length);
  for (const i of [2, 1].filter(n => n < count)) {
    await page(n => { [...document.querySelectorAll('main a')].filter(a => a.textContent.includes('add_box'))[n]?.click(); }, i);
    for (let t = 0; t < 12; t++) { if (await page(formOpen)) { await sleep(testUrl ? 200 : 2000); return project; } await sleep(400); }
    await page(() => { [...document.querySelectorAll('[role=dialog] *')].find(e => !e.children.length && e.textContent.trim() === 'close')?.click(); });
    await sleep(600);
  }
  tell('\nThe New Task form did not open by itself. In the portal window, click the green + on the Task Board to open it (2 minutes).');
  ui?.stoppable(true);
  try { await until('New Task form', 120, formOpen); } finally { ui?.stoppable(false); }
  return project;
}
const readTask = () => page((name, hours, start, end, sel) => {
  const v = f => document.querySelector(f)?.value ?? '';
  const t = f => document.querySelector(f)?.innerText.trim().replace(/\s+/g, ' ') ?? '';
  return { name: v(name), resource: t(sel[0]), sprint: t(sel[1]), module: t(sel[2]), activity: t(sel[3]), type: t(sel[4]), priority: t(sel[5]),
    description: (document.querySelector('[role=dialog] [contenteditable=true]')?.innerText ?? '').trim().replace(/\s+/g, ' '), hours: v(hours), start: v(start), end: v(end) };
}, ...['txtTaskName', 'txtHoursAlligned', 'start', 'end'].map(f => at(FORM, f)),
['ddlResource', 'ddlSprint', 'ddlModule', 'ddlActivity', 'ddlTaskType', 'ddlPriority'].map(f => at(FORM, f)));
/** The options of a dropdown, without "Select ...". */
async function optionsOf(selector, label) {
  for (let i = 0; i < 10; i++) {
    await openDropdown(selector, label);
    await sleep(700);
    const list = await page(() => [...document.querySelectorAll('mat-option')].map(o => o.innerText.trim()));
    await page(() => { [...document.querySelectorAll('.cdk-overlay-transparent-backdrop')].pop()?.click(); });
    await sleep(400);
    const real = list.filter(o => o && !/^select\b/i.test(o));
    if (real.length) return real; // options that depend on the previous choice can come late
    await sleep(600);
  }
  throw new Stop(`No options found for ${label}.`);
}
/** Shows the portal's own options of a dropdown and picks the user's choice. */
async function askOption(field, label, fixed, { extra, ...show } = {}) {
  const options = await optionsOf(at(FORM, field), label);
  const now = oneLine(await page(f => document.querySelector(f).innerText, at(FORM, field)));
  const chosen = options.find(o => oneLine(o) === now);
  if (fixed && now === fixed) return now;
  if (fixed && options.includes(fixed)) {
    await pickOption(field, fixed, FORM);
    await sleep(500);
    return fixed;
  }
  if (!ui) tell(`\n${label}:\n` + options.map((o, i) => `  ${i + 1}. ${o}`).join('\n'));
  const pick = await choose(chosen ? `Number (Enter = ${now}):` : 'Number:', [...options.map((_, i) => String(i + 1)), ...(extra ? [extra] : [])],
    chosen && String(options.indexOf(chosen) + 1), { title: `New task: ${label}`, label, labels: options, best: 'Already selected', ...show });
  if (pick === extra) return extra;
  const value = options[Number(pick) - 1];
  if (value === chosen) return now;
  await pickOption(field, value, FORM);
  await sleep(500);
  return value.replace(/\s+/g, ' ');
}
const oneLine = t => t.trim().replace(/\s+/g, ' ');
async function askText(question, fallback, limit) {
  for (;;) {
    const v = oneLine(await ask(fallback ? `${question}\n  (Enter = ${fallback})\n ` : question) || fallback || '');
    if (v && v.length <= limit) return v;
    tell(v ? `  This has ${v.length} characters. The limit is ${limit}.` : '  This cannot be empty.');
  }
}
async function askDay(question, usual = '') {
  let d;
  do d = portalDate(await ask(`${question}${usual && ` (Enter = ${usual})`}:`) || usual); while (!d);
  return d;
}
/** What the user has to say about a new task. taken(name): a task of that name exists. */
async function askTask(entry, taken, rows, dates) {
  const said = entry?.hints ?? {};
  const guess = said.role ?? 'Developer'; // always asked: a small LLM takes "BA ke saath meeting" for being a BA
  if (ui) {
    const day = entry?.date ?? today(), roles = [...Object.keys(TASK_TYPES), NO_TYPE];
    return askForm('What is the new task?', [
      { key: 'name', label: 'Task name (in English)', type: 'text', value: entry?.task, check: CHECK.text(TASK_LIMIT) },
      { key: 'role', label: 'Task Type, by your role (optional)', type: 'choice', options: roles, value: guess, hint: Object.keys(TASK_TYPES).map(r => `${r} = ${TASK_TYPES[r]}`).join(', '), check: CHECK.one(roles) },
      { key: 'description', label: 'Task Description (in English)', type: 'long', value: entry?.action, check: CHECK.text(2000) },
      { key: 'hours', label: 'Hours Alligned (total hours for this task)', type: 'text', value: said.taskHours, check: CHECK.taskHours },
      { key: 'start', label: 'Plan Start Date', type: 'date', value: said.start ?? dates?.[0] ?? day, check: CHECK.day },
      { key: 'end', label: 'Plan End Date', type: 'date', value: said.end ?? dates?.[1] ?? day, hint: dates ? `Filled in from the sprint: ${dates.join(' to ')}. You can change both, but they must stay inside it.` : 'Both dates must be inside the chosen sprint.', check: CHECK.day },
    ], { rows, button: 'Next: Priority', all: v => sortable(v.end) < sortable(v.start) ? { end: 'The End Date cannot be before the Start Date.' } : taken(v.name) ? { name: 'A task with this name already exists. Enter another name.' } : {} });
  }
  let name;
  for (;;) {
    name = await askText('Name of the new task (in English):', entry?.task, TASK_LIMIT);
    if (!taken(name)) break;
    tell('  A task with this name already exists. Enter another name.');
  }
  const role = await choose(`Your role for the Task Type (1=Developer, 2=Tester, 3=BA, 4=${NO_TYPE}, Enter = ${guess}):`, [...Object.keys(TASK_TYPES), NO_TYPE], guess);
  const description = await askText('Task Description:', entry?.action, 2000);
  let hours = said.taskHours;
  while (!hours || !/^[1-9]\d{0,2}$/.test(hours)) hours = await ask('Hours Alligned (whole hours, 1 to 999):');
  let { start, end } = said;
  while (!start || !end || end.split('/').reverse().join('') < start.split('/').reverse().join('')) {
    start = await askDay('Plan Start Date (dd-mm-yyyy)', dates?.[0]);
    end = await askDay('Plan End Date (dd-mm-yyyy)', dates?.[1]);
    const n = d => d.split('/').reverse().join('');
    if (n(end) < n(start)) tell('  The End Date cannot be before the Start Date.');
  }
  return { name, role, description, hours, start, end };
}
const sortable = d => d.split('/').reverse().join('');
const SPRINTS = ['Current', 'Previous'];
async function pickPreviousSprint() {
  const sprints = await optionsOf(at(FORM, 'ddlSprint'), 'Sprint');
  const before = previousOf(sprints, sprintNo((await readTask()).sprint) || Math.max(...sprints.map(sprintNo)));
  if (!before) throw new Stop('The portal shows no sprint before the current one. The task was not created.');
  await pickOption('ddlSprint', before, FORM);
  await sleep(testUrl ? 200 : 1500);
  if (sprintNo((await readTask()).sprint) !== sprintNo(before)) throw new Stop('The previous sprint could not be chosen. The task was not created.');
}
/** Creates a task after the user's yes. Returns { name, sprint, project }, or null when it was not (surely) created. shown: the sprint of the existing tasks. */
async function createTask(entry, existing, shown = 'Current', project = '') {
  const said = entry?.hints ?? {};
  const same = (list, n) => list.some(t => oneLine(t.name).toLowerCase() === n.toLowerCase());
  // Module first: it tells what the task can be. The sprint is chosen on the same screen, because the portal fills its lists by sprint.
  const usual = existing[0]?.project;
  let which = shown, module, problem = '';
  for (;;) {
    tell('\nOpening the Task Board...');
    project = await openNewTask(project, usual);
    if (which === 'Previous') await pickPreviousSprint();
    const other = which === 'Current' ? 'P' : 'C';
    module = await askOption('ddlModule', 'Module', undefined, { problem, text: `${project ? `Project: ${project}. ` : ''}Choose the module first. Then the activity, and then you write the task.`, extra: other,
      tabs: SPRINTS.map(s => ({ value: s[0], label: `${s} sprint`, on: s === which })) });
    if (module !== other) break;
    problem = '';
    const next = which === 'Current' ? 'Previous' : 'Current';
    try { existing = await tasksOf(next, project); which = next; } catch (e) { // without its tasks a second task of the same name could be made
      if (!(e instanceof Stop) || next === 'Current' || socket.readyState !== WebSocket.OPEN) throw e;
      problem = `${e.message} The new task goes into the current sprint.`;
    }
  }
  const activity = await askOption('ddlActivity', 'Activity', undefined, { text: `Module: ${module}` });
  const dates = which === 'Previous' ? existing.dates : await boardDates(ofProject(existing, project));
  const { name, role, description, hours, start, end } = await askTask(entry, n => same(ofProject(existing, project), n), [...(project ? [['Project', project]] : []), ['Sprint', (await readTask()).sprint], ['Module', module], ['Activity', activity]], dates);
  if (role !== NO_TYPE) {
    try { await askOption('ddlTaskType', 'Task Type', TASK_TYPES[role]); } catch (e) { // optional: go on without it, the last question shows it
      if (!(e instanceof Stop) || socket.readyState !== WebSocket.OPEN) throw e;
      tell(`${e.message} Going on without a Task Type.`);
    }
  }
  const { type } = await readTask();
  const priority = await askOption('ddlPriority', 'Priority', said.priority);
  if (!(await readTask()).sprint || /^select/i.test((await readTask()).sprint)) await askOption('ddlSprint', 'Sprint');
  await typeInto('txtTaskName', name, FORM);
  await typeInto('txtHoursAlligned', hours, FORM);
  await page(() => { document.querySelector('[role=dialog] [contenteditable=true]').focus(); });
  await sleep(200);
  await send('Input.insertText', { text: description });
  await page(f => {
    let box = document.querySelector(f);
    while (box && !box.querySelector?.('button')) box = box.parentElement;
    box.querySelector('button').click();
  }, at(FORM, 'start'));
  await pickDay(start);
  await pickDay(end);
  await sleep(300);

  const { sprint } = await readTask();
  const want = { name, sprint, module, activity, type, priority, description, hours, start, end };
  const differs = f => Object.keys(want).filter(k => f[k] !== want[k]);
  let form = await readTask();
  const moved = async () => { // the board may be loading at this moment: look again before stopping
    for (let i = 0; i < 6; i++) { if ((await boardProject()).now === project) return false; await sleep(500); }
    return true;
  };
  if (await moved()) throw new Stop('The project on the Task Board has changed. The task was not created.');
  if (differs(form).length) throw new Stop('These fields of the New Task form were not filled correctly: ' + differs(form).join(', ') + '. The task was not created.');
  if (!ui) tell(`\n--- New task (not saved yet) ---
  Task name   : ${form.name}
  Project     : ${project}
  Resource    : ${form.resource}
  Sprint      : ${form.sprint}
  Module      : ${form.module}
  Activity    : ${form.activity}
  Task Type   : ${typeShown(form.type)}
  Description : ${form.description}
  Hours       : ${form.hours}
  Priority    : ${form.priority}
  Plan        : ${form.start} to ${form.end}
Release is empty. If you need it, choose it in the portal window now.`);
  if (!await yesNo('Create this new task on the portal?', { text: 'Nothing is saved yet. Release is empty; if you need it, choose it in the portal window first.', yes: 'Yes, create task', no: 'No',
    rows: [['Task', form.name], ...(project ? [['Project', project]] : []), ['Resource', form.resource], ['Sprint', form.sprint], ['Module', form.module], ['Activity', form.activity], ['Task Type', typeShown(form.type)],
      ['Description', form.description], ['Hours', form.hours], ['Priority', form.priority], ['Plan', `${form.start} to ${form.end}`]] })) { result('info', 'The task was not created.'); return null; }
  await checkPortal();
  form = await readTask();
  if (await moved()) throw new Stop('The project on the Task Board has changed. The task was not created.');
  if (differs(form).length) throw new Stop('The form changed in the meantime: ' + differs(form).join(', ') + '. The task was not created.');
  saveClicked = true;
  await page(() => { [...document.querySelectorAll('[role=dialog] button')].find(b => /Save & Close/.test(b.innerText)).click(); });
  // One click only. The task list, not the popup, decides whether it was created.
  let message = '', confirmed = false;
  for (let i = 0; i < 50; i++) {
    await sleep(400);
    const now = await page(() => {
      const all = [...document.querySelectorAll('[role=dialog]')];
      const isForm = d => !!d.querySelector('[formcontrolname="txtTaskName"],[name="txtTaskName"]');
      return { form: all.some(isForm), popup: all.filter(d => !isForm(d)).map(d => d.innerText.replace(/\s+/g, ' ').trim()).find(Boolean) ?? '' };
    });
    if (now.popup && /are you sure/i.test(now.popup)) {
      if (!confirmed) await page(() => { [...document.querySelectorAll('[role=dialog] button')].find(b => /^(save|yes)$/i.test(b.innerText.trim()))?.click(); });
      confirmed = true;
    } else if (now.popup) { message = now.popup; break; } else if (!now.form && i > 4) break;
  }
  let made;
  try { made = ofProject(await tasksOf(which, project), project).some(t => oneLine(t.name) === name); } catch (e) {
    throw new Stop(`${e.message} The new task may have been created: check the Task Board on the portal before you create it again.`);
  }
  if (made) { result('ok', `\nNEW TASK CREATED: ${name}`); return { name, sprint: which, project }; }
  result('bad', `\nThe new task does not appear in the list.${message ? ' Portal: ' + message : ''}\nCheck the Task Board on the portal before you create it again.`);
  return null;
}

// ---------- entry from git ----------
const run = (exe, args, options) => new Promise(done => {
  let out = '';
  const { input, ...rest } = options;
  const p = spawn(exe, args, { windowsHide: true, ...rest });
  if (input !== undefined) { p.stdin.on('error', () => {}); p.stdin.end(input); }
  p.stdout?.setEncoding('utf8').on('data', d => { out += d; });
  p.on('error', () => done({ code: -1, out }));
  p.on('close', code => done({ code, out }));
});
/** Signs in to the Claude CLI when needed: the user does it in the browser, from a window of its own. */
async function claudeReady() {
  const status = async () => {
    const r = await run('claude', ['auth', 'status'], { stdio: ['ignore', 'pipe', 'ignore'] });
    return r.code === -1 ? 'missing' : /"loggedIn":\s*true/.test(r.out);
  };
  const now = await status();
  if (now === 'missing') { result('bad', `\nThe Claude CLI was not found. Choose another LLM with ${way('L')}, or write the entry yourself with ${way('N')}.`); return false; }
  if (now) return true;
  tell('\nYou are not logged in to Claude (this is separate from the portal login).');
  if (!await yesNo('Log in now? A browser will open; sign in with your Claude account.', { title: 'Log in to Claude?', text: 'This is separate from the portal login. A browser will open; sign in there with your Claude account.', yes: 'Yes, log in', no: 'Not now' })) return false;
  tell('Waiting for the Claude login...');
  await run('cmd.exe', ['/d', '/c', 'start "Claude login" /wait claude auth login'], { stdio: 'ignore', windowsVerbatimArguments: true });
  if (await status() === true) { tell('Logged in to Claude.'); return true; }
  result('bad', `The Claude login did not finish. Try again, choose another LLM with ${way('L')}, or write the entry yourself with ${way('N')}.`);
  return false;
}
const fake = testUrl && process.env.PROMOT_TEST_AGENT;
let team = false; // true once the user has used an agent: then the matcher helps too
const rowsOf = e => [['Date', e.date], ['Task', e.task], ['Action', e.action], ['Remark', e.remark]];
// The folder whose git changes become entries: a whole repository or one project inside it.
const FOLDER_FILE = testUrl ? process.env.PROMOT_TEST_LLM && join(dirname(process.env.PROMOT_TEST_LLM), 'git-folder.json') : join(ROOT, 'git-folder.json');
let folders = { folder: testUrl ? process.env.PROMOT_TEST_FOLDER ?? '' : 'D:\\MPPMCL-JAVA\\MPPMCLJAVA', used: [] };
try { const c = JSON.parse(readFileSync(FOLDER_FILE, 'utf8')); if (typeof c.folder === 'string' && Array.isArray(c.used)) folders = c; } catch { /* no choice made yet */ }
const gitIn = async (folder, ...a) => { const r = await run('git', ['--no-optional-locks', '-C', folder, ...a], { stdio: ['ignore', 'pipe', 'ignore'] }); return r.code ? null : r.out.trim(); };
/** Why the folder cannot be used, or nothing. */
async function folderProblem(folder) {
  if (!folder || !existsSync(folder)) return `This folder was not found: ${folder || 'none chosen'}.`;
  if ((await run('git', ['--version'], { stdio: 'ignore' })).code) return 'Git was not found on this computer.';
  if (await gitIn(folder, 'rev-parse', '--show-toplevel') === null) return `This folder is not in a git repository: ${folder}.`;
  if (await gitIn(folder, 'rev-parse', '--verify', 'HEAD') === null) return `This git repository has no commit yet: ${folder}.`;
}
/** The repository of a folder and the projects in it (a folder with a build file). */
async function projectsOf(folder) {
  const root = existsSync(folder) && await gitIn(folder, 'rev-parse', '--show-toplevel');
  if (!root) return [];
  const files = await gitIn(root, '-c', 'core.quotepath=off', 'ls-files', '--', ...['pom.xml', 'package.json', 'build.gradle', 'pyproject.toml', '*.csproj'].map(n => `:(glob)**/${n}`)) ?? '';
  const inside = [...new Set(files.split('\n').filter(Boolean).map(f => dirname(f)))].filter(d => d !== '.' && d.split('/').length <= 3);
  // A folder that only holds other projects adds nothing next to the whole repository.
  return [root, ...inside.filter(d => !inside.some(x => x.startsWith(d + '/'))).map(d => `${root}/${d}`)].map(normalize);
}
/** The folder window of Windows. '' when the user closes it, null when it cannot open. */
async function browseFolder(start) {
  if (testUrl) return process.env.PROMOT_TEST_BROWSE ?? '';
  const script = `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms
$top = New-Object System.Windows.Forms.Form -Property @{TopMost=$true; ShowInTaskbar=$false; Opacity=0; StartPosition='CenterScreen'}; $top.Show(); $top.Activate()
$d = New-Object System.Windows.Forms.FolderBrowserDialog -Property @{Description='Choose the project folder for "Create from git"'; ShowNewFolderButton=$false; SelectedPath=$env:PROMOT_START}
if ($d.ShowDialog($top) -eq 'OK') { [Console]::Out.Write($d.SelectedPath) }; $top.Close()`;
  const r = await run('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { env: { ...process.env, PROMOT_START: start }, stdio: ['ignore', 'pipe', 'ignore'] });
  return r.code ? null : r.out.trim();
}
async function chooseFolder() {
  let problem = '';
  for (;;) {
    const list = [...new Set([...await projectsOf(folders.folder), ...folders.used].map(normalize))].filter(existsSync).slice(0, 12);
    const now = list.indexOf(normalize(folders.folder || '.')) + 1, root = list[0];
    if (!ui) tell(`\n${problem}\nGit folder:\n` + list.map((f, i) => `  ${i + 1}. ${f}`).join('\n') + '\n  O. Another folder\n  W. Write the path');
    const pick = await choose(`Number, O or W${now ? ` (Enter = ${now})` : ''}:`, [...list.map((_, i) => String(i + 1)), 'O', 'W'], now ? String(now) : undefined, { title: 'Which project folder should "Create from git" read?', label: 'Folder', best: 'In use now', problem, plain: true,
      text: 'The agent writes the entry from the git changes in this folder. The tool only reads it.', labels: [...list.map(f => basename(f) + (f === root && list.length > 1 && list[1].startsWith(root) ? ' (all projects)' : '')), 'Browse for another folder...', 'Type the path'], details: list });
    problem = '';
    let folder = list[Number(pick) - 1];
    if (pick === 'O') {
      tell('A window for choosing the folder is open. Choose the folder there.');
      folder = await browseFolder(folders.folder);
      if (folder === null) { problem = 'The folder window could not be opened. Type the path instead.'; continue; }
      if (!folder) continue;
    }
    if (pick === 'W') folder = ui ? (await askForm('Project folder', [{ key: 'path', label: 'Path of the folder', type: 'text', value: folders.folder, hint: 'For example D:\\Projects\\my-app', check: CHECK.text(500) }], { button: 'Use this folder' })).path : await askText('Path of the folder:', '', 500);
    folder = normalize(folder.replace(/^"|"$/g, '')).replace(/(?<!:)[\\/]+$/, '');
    problem = !isAbsolute(folder) ? 'Enter the whole path, starting with the drive (for example D:\\Projects\\my-app).' : await folderProblem(folder) ?? '';
    if (problem) continue;
    folders = { folder, used: [folder, ...folders.used.filter(f => f !== folder)].slice(0, 5) };
    writeFileSync(FOLDER_FILE, JSON.stringify(folders) + '\n');
    result('ok', `"Create from git" now reads ${folder}`);
    return;
  }
}
/** That day's git work as text, or null. */
async function gitWork(date) {
  if (fake || testUrl) return 'test';
  const git = await run(process.execPath, [join(ROOT, 'program', 'git-work.mjs'), date], { cwd: ROOT, env: { ...process.env, PROMOT_GIT_FOLDER: folders.folder }, stdio: ['ignore', 'pipe', 'ignore'] });
  return git.code ? null : git.out;
}
/** The writer turns that day's git work into Pending rows, the reviewer checks each. Returns the rows to fill. */
async function entryFromGit(date) {
  const problem = !testUrl && await folderProblem(folders.folder);
  if (problem) { result('bad', `${problem} Choose the folder with ${ui ? '"Change folder" under "Create from git"' : 'F'}.`); return []; }
  if (!await llmReady()) return [];
  team = true;
  const work = await gitWork(date);
  if (work === null) { result('bad', `\nGit could not be read. Write the entry yourself with ${way('N')}.`); return []; }
  tell(`\n[Writer] Reading the git work of ${date} in ${folders.folder || 'the test'}...`);
  if (llm.provider === 'ollama') tell('  Without a GPU this can take more than 10 minutes (it stops at 20). To go faster, stop it and choose another LLM.');
  const w = await askAgent('promot-entry-writer', { date, gitWork: work, olderRows: readEntries() });
  if (!w) { result('bad', `[Writer] Could not write the entry. Try again, or write it yourself with ${way('N')}.`); return []; }
  tell(`[Writer] ${w.reason}`);
  const added = w.entries.filter(e => e.task && e.action && e.remark).slice(0, 2).map(e => addEntry({ date, task: oneLine(e.task), action: oneLine(e.action), remark: oneLine(e.remark) }));
  if (!added.length) result('info', `\nNo new entry was created. ${w.reason}`);
  const kept = [];
  for (const { no } of added) {
    const entry = () => readEntries().find(e => e.no === no);
    const r = await review(entry(), 'git');
    if (r?.verdict === 'fix') setText(no, r);
    if (r?.verdict === 'duplicate' && !await yesNo('Keep this entry anyway?', { text: r.reason, warn: true, rows: rowsOf(entry()), yes: 'Yes, keep it', no: 'No, it is a duplicate' })) { setStatus(no, 'Duplicate'); continue; }
    const e = entry();
    tell(`\nNew entry ${e.no} (${e.date})\n  Task   : ${e.task}\n  Action : ${e.action}\n  Remark : ${e.remark}`);
    kept.push(e);
  }
  if (kept.length) result('ok', `New entry ${kept.map(e => e.no).join(' and ')} is ready. Read the text; to correct it, ${ui ? 'click "Edit"' : 'change it in entries.md now'}.`);
  return kept;
}

// ---------- the team: planner, writer (above), reviewer, matcher ----------
// The agents only answer; this program passes the answers on, checks them, and asks the user before every save.
const text = { type: ['string', 'null'] }, number = { type: ['number', 'null'] };
const oneOf = (...v) => ({ type: ['string', 'null'], enum: [...v, null] });
const object = p => ({ type: 'object', properties: p, required: Object.keys(p), additionalProperties: false });
const SCHEMAS = {
  'promot-entry-writer': object({ entries: { type: 'array', items: object({ task: { type: 'string' }, action: { type: 'string' }, remark: { type: 'string' } }) }, reason: { type: 'string' } }),
  'promot-planner': object({ intent: { type: 'string', enum: ['git', 'described', 'new_task', 'unclear'] }, question: text, date: text, task: text, action: text,
    remark: text, hours: number, workFrom: oneOf('Office', 'Home', 'Hybrid'), status: oneOf('WIP', 'Completed'), role: oneOf('Developer', 'Tester', 'BA'),
    newTask: { type: 'boolean' }, taskHours: number, start: text, end: text, priority: oneOf('High', 'Low', 'Medium') }),
  'promot-reviewer': object({ verdict: { type: 'string', enum: ['ok', 'fix', 'duplicate'] }, duplicateOf: number, task: text, action: text, remark: text, reason: { type: 'string' } }),
  'promot-task-matcher': object({ choice: { type: 'integer' }, newName: text, reason: { type: 'string' } }),
};
/** Whether an answer fits its schema: other LLMs do not all keep to it. */
function fits(v, sc) {
  if (sc.enum && !sc.enum.includes(v)) return false;
  return [sc.type].flat().some(t => t === 'null' ? v === null : t === 'array' ? Array.isArray(v) && v.every(x => fits(x, sc.items))
    : t === 'object' ? !!v && typeof v === 'object' && sc.required.every(k => k in v && fits(v[k], sc.properties[k]))
      : t === 'integer' ? Number.isInteger(v) : typeof v === t);
}
/** One agent's structured answer, or null when it gave none: every step also works without it. */
async function askAgent(name, input) {
  const schema = SCHEMAS[name];
  let answer = null;
  const stopper = new AbortController();
  ui?.stoppable(true);
  const watch = ui && setInterval(() => { if (ui.closed || ui.stopped) stopper.abort(); }, 300);
  try { answer = await (llm.provider === 'claude' ? askClaude : askOther)(name, schema, JSON.stringify(input, null, 1), stopper.signal); } catch (e) {
    if (stopper.signal.aborted) answer = null; else
    if (!(e instanceof SyntaxError)) tell(`  (${LLMS[llm.provider].name}: ${e.message})`);
  }
  clearInterval(watch);
  if (ui?.closed) throw new Quit();
  if (ui?.stopped) { ui.stoppable(false); throw new Back(); }
  ui?.stoppable(false);
  if (answer && typeof answer === 'object') for (const k of schema.required) if (!(k in answer) && fits(null, schema.properties[k])) answer[k] = null;
  return fits(answer, schema) ? answer : null;
}
async function askClaude(name, schema, input, signal) {
  const [exe, args] = fake ? [process.execPath, [fake, name]] : ['claude', ['-p', '--agent', name, '--output-format', 'json',
    '--json-schema', JSON.stringify(schema), '--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence',
    '--effort', 'low', '--tools', '']];
  const { out } = await run(exe, args, { cwd: ROOT, stdio: ['pipe', 'pipe', 'ignore'], input, timeout: 180000, signal });
  return JSON.parse(out).structured_output;
}

// ---------- the LLM behind the agents: the user's choice, kept in llm.json (never a key) ----------
const LLMS = {
  claude: { name: 'Claude' },
  openai: { name: 'OpenAI (GPT)', url: 'https://api.openai.com/v1', key: 'OPENAI_API_KEY' },
  gemini: { name: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai', key: 'GEMINI_API_KEY' },
  ollama: { name: 'Ollama (on this computer)', url: (testUrl && process.env.PROMOT_TEST_OLLAMA) || 'http://localhost:11434' },
  other: { name: 'Other (OpenAI-compatible API)', key: 'LLM_API_KEY' },
};
const LLM_FILE = testUrl ? process.env.PROMOT_TEST_LLM : join(ROOT, 'llm.json');
let llm = { provider: 'claude' };
try { const c = JSON.parse(readFileSync(LLM_FILE, 'utf8')); if (LLMS[c.provider]) llm = c; } catch { /* no choice made yet: Claude */ }
const llmName = () => LLMS[llm.provider].name + (llm.model ? `, ${llm.model}` : '');
const isLocal = url => ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
/** node:http instead of fetch: a local LLM can think for longer than fetch waits. */
function call(url, body, minutes = 3, signal = null) {
  const key = LLMS[llm.provider].key && process.env[LLMS[llm.provider].key];
  return new Promise((ok, no) => {
    const q = (url.startsWith('https:') ? https : http)(url, { method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, signal: AbortSignal.any([AbortSignal.timeout(minutes * 60000), signal].filter(Boolean)) }, r => {
      let out = '';
      r.setEncoding('utf8').on('data', d => { out += d; }).on('error', () => no(new Error('jawab beech me toot gaya')));
      r.on('end', () => {
        if (r.statusCode === 200) { try { ok(JSON.parse(out)); } catch { no(new Error('the answer could not be read')); } return; }
        // Only the status: the text of an error can repeat part of the key.
        const why = { 400: 'the request was refused (check the key or model)', 401: 'the API key is wrong', 403: 'this key has no permission', 404: 'the model or address was not found', 429: 'the limit or balance is used up' }[r.statusCode] ?? 'a server problem';
        no(Object.assign(new Error(`${why}, code ${r.statusCode}`), { status: r.statusCode }));
      });
    });
    q.on('error', e => no(new Error(e.name === 'TimeoutError' || e.code === 'ABORT_ERR' ? `no answer within ${minutes} minutes` : 'no connection')));
    q.end(body && JSON.stringify(body));
  });
}
async function askOther(name, schema, input, signal) {
  const base = llm.url ?? LLMS[llm.provider].url;
  const rules = readFileSync(join(ROOT, '.claude', 'agents', `${name}.md`), 'utf8').replace(/^---[\s\S]*?\n---\s*/, '');
  const messages = [{ role: 'system', content: `Agent: ${name}\n\n${rules}\n\nAnswer with one JSON object only, no other text. All fields must be there; use null for what is not known. JSON schema:\n${JSON.stringify(schema)}` },
    { role: 'user', content: input }];
  let out;
  if (llm.provider === 'ollama') {
    // Its own API: only there the context can be made long enough. A shorter one silently drops the start of the input.
    const size = Math.ceil((messages[0].content.length + input.length) / 2.8) + 1200;
    out = (await call(`${base}/api/chat`, { model: llm.model, messages, stream: false, format: schema, options: { temperature: 0, num_ctx: Math.max(4096, Math.min(size, 32768)) } }, 20, signal)).message?.content;
  } else {
    const body = { model: llm.model, messages };
    const strict = { type: 'json_schema', json_schema: { name: name.replaceAll('-', '_'), strict: true, schema } };
    const answer = await call(`${base}/chat/completions`, { ...body, response_format: strict }, 3, signal)
      .catch(e => { if (e.status !== 400) throw e; return call(`${base}/chat/completions`, body, 3, signal); }); // not every API takes a schema
    out = answer.choices?.[0]?.message?.content;
  }
  return JSON.parse(/\{[\s\S]*\}/.exec(out ?? '')?.[0] ?? '');
}
async function models() {
  const base = llm.url ?? LLMS[llm.provider].url;
  const list = llm.provider === 'ollama' ? (await call(`${base}/api/tags`, null, 0.3)).models.map(m => ({ id: m.name, chat: !m.capabilities || m.capabilities.includes('completion') }))
    : (await call(`${base}/models`, null, 0.5)).data.map(m => ({ id: m.id.replace(/^models\//, ''), chat: true }));
  return list.filter(m => m.chat && !/embed|tts|whisper|audio|image|dall-e|realtime|moderation|transcribe|sora|veo/i.test(m.id)).map(m => m.id).sort();
}
async function llmReady() {
  if (llm.provider === 'claude') return !!fake || claudeReady();
  const { key, name } = LLMS[llm.provider];
  if (key && !process.env[key] && !isLocal(llm.url ?? LLMS[llm.provider].url)) { keyHelp(key); return false; }
  try { await models(); return true; } catch (e) {
    result('bad', `\n${name} is not working: ${e.message}. Change the LLM with ${way('L')}, or write the entry yourself with ${way('N')}.`);
    return false;
  }
}
const keyHelp = key => result('bad', `\nNo API key found. Do not type the key in this window or in any file:
  1. Open "Edit environment variables for your account" from the Windows Start menu.
  2. New: name ${key}, value your API key.
  3. Close this window and start the program again.`);
/** The user picks the LLM. It is kept only after it answered a short test. */
async function chooseLlm() {
  const old = llm, ids = Object.keys(LLMS);
  if (!ui) tell(`\nWhich LLM should the agents use? Now: ${llmName()}\n` + ids.map((id, i) => `  ${i + 1}. ${LLMS[id].name}`).join('\n'));
  const provider = await choose('Number (Enter = no change):', [...ids, 'keep'], ui ? old.provider : 'keep', { title: 'Which LLM should the agents use?', text: `Now: ${llmName()}`, best: 'In use now',
    labels: [...ids.map(id => LLMS[id].name), 'No change'], details: ids.map(id => id === 'claude' ? 'Needs a Claude account login' : id === 'ollama' ? 'Data stays on this computer. Slow' : `Needs an API key (${LLMS[id].key})`) });
  if (provider === 'keep') return;
  llm = { provider };
  const back = why => { const asked = ui && !why; llm = old; (asked ? tell : t => result('info', t))(`${why ? why + ' ' : ''}The LLM was not changed. Now: ${llmName()}`); };
  if (provider === 'other') {
    const url = (ui ? (await askForm('Another LLM', [{ key: 'url', label: 'API address', type: 'text', hint: 'For example https://.../v1', check: CHECK.text(500) }])).url : await ask('API address (for example https://.../v1):')).replace(/\/+$/, '');
    if (!URL.canParse(url) || !(url.startsWith('https://') || (url.startsWith('http://') && isLocal(url)))) return back('The address must start with https:// (http:// also works for this computer).');
    llm.url = url;
  }
  if (provider === 'claude') { if (!await llmReady()) return back(); } else {
    const base = llm.url ?? LLMS[provider].url;
    if (!isLocal(base) && !await yesNo(`Your words, that day's git changes, entries.md and the portal's task names will be sent to ${new URL(base).hostname}. Is that OK?`, { title: 'Your data will leave this computer. Is that OK?', warn: true,
      text: `Your words, that day's git changes, entries.md and the portal's task names will be sent to ${new URL(base).hostname}.`, yes: 'Yes, that is OK', no: 'No' })) return back();
    if (!await llmReady()) return back();
    const list = await models();
    if (!list.length) return back('No model was found.');
    if (!ui) tell('\nModel:\n' + list.map((m, i) => `  ${i + 1}. ${m}`).join('\n'));
    llm.model = await choose('Number or name of the model:', list, undefined, { title: 'Which model?', text: LLMS[provider].name, label: 'Model' });
  }
  tell(`\nTesting ${llmName()} with a short Hinglish sentence...`);
  const t = Date.now();
  const p = await askAgent('promot-planner', { today: '23-12-2026', userWords: 'kal office me 3 ghante user support kiya, kaam pura ho gaya' });
  const wrong = !p ? ['jawab'] : Object.entries({ intent: 'described', date: '22-12-2026', hours: 3, workFrom: 'Office', status: 'Completed' }).filter(([k, v]) => p[k] !== v).map(([k]) => k);
  tell(`  ${Math.round((Date.now() - t) / 1000)} seconds. ${wrong.length ? 'Understood wrongly: ' + wrong.join(', ') : 'Understood correctly.'}`);
  if (!p) return back('This LLM gave no usable answer.');
  if (wrong.length && !await yesNo('This LLM may make mistakes. Use it anyway?', { text: `Understood wrongly in the test: ${wrong.join(', ')}`, warn: true, yes: 'Yes, keep it', no: 'No' })) return back();
  writeFileSync(LLM_FILE, JSON.stringify(llm, null, 2) + '\n');
  result('ok', `The agents now use ${llmName()}.`);
}
async function review(entry, source, words) {
  tell('\n[Reviewer] Checking the entry...');
  const { task, action, remark, date } = entry;
  const input = { source, date, task, action, remark, olderRows: readEntries().filter(e => e.no !== entry.no) };
  if (source === 'user') input.userWords = words;
  else input.gitWork = await gitWork(date);
  const r = await askAgent('promot-reviewer', input);
  if (!r || (r.verdict === 'fix' && !(r.task && r.action && r.remark))) { tell('[Reviewer] The check did not work. Read the text carefully yourself.'); return null; }
  tell(`[Reviewer] ${{ ok: 'OK', fix: 'Corrected', duplicate: `Looks like entry ${r.duplicateOf ?? '?'}` }[r.verdict]}: ${r.reason}`);
  return r;
}
/** The user's own words to an entry (or a new task) with everything they already told. Null: back to the menu. */
async function entryFromWords(words) {
  if (!await llmReady()) return null;
  team = true;
  let plan;
  for (let round = 0; ; round++) {
    tell('\n[Planner] Reading your words...');
    plan = await askAgent('promot-planner', { today: today(), userWords: words });
    if (!plan) { result('bad', `[Planner] Could not understand this. Choose ${way('G')} or ${way('N')}.`); return null; }
    if (plan.intent !== 'unclear') break;
    if (round === 2) { result('bad', `[Planner] Could not understand this. Choose ${way('G')} or ${way('N')}.`); return null; }
    const question = plan.question || 'What did you work on? Please say a little more.';
    words += '\n' + (ui ? (await askForm('Tell me a little more', [{ key: 'more', label: question, type: 'long', check: CHECK.text(2000) }])).more : await ask(`[Planner] ${question}\n `));
  }
  const day = v => (v && portalDate(v)) || null;
  const steps = plan.hours && plan.hours >= 0.5 && plan.hours <= 8 && Number.isInteger(plan.hours * 2);
  const hints = { hours: steps ? plan.hours.toFixed(2) : null, workFrom: plan.workFrom, status: plan.status, role: plan.role, newTask: plan.newTask,
    taskHours: Number.isInteger(plan.taskHours) && plan.taskHours > 0 && plan.taskHours < 1000 ? String(plan.taskHours) : null,
    start: day(plan.start), end: day(plan.end), priority: plan.priority };
  const known = [['Work', { git: 'entry from git', described: plan.action, new_task: 'new task: ' + (plan.task ?? '') }[plan.intent]],
    ['Date', plan.intent === 'new_task' ? null : day(plan.date) ?? 'not given'], ['Hours', hints.hours], ['Work From', hints.workFrom], ['Status', hints.status], ['Role', hints.role]];
  tell('[Planner] Understood:\n' + known.filter(k => k[1]).map(k => `  ${k[0].padEnd(9)} : ${k[1]}`).join('\n'));
  if (plan.intent === 'new_task') return { onlyTask: true, task: plan.task, action: plan.action, hints };
  const date = (day(plan.date) ?? (ui ? (await askForm('Which day was this work?', [{ key: 'date', label: 'Date', type: 'date', value: today(), check: CHECK.day }])).date : portalDate(await askDate()))).replaceAll('/', '-');
  if (plan.intent === 'git') {
    const [first, ...more] = await entryFromGit(date);
    if (more.length) tell(`\ne.no).join(', ')} Pending rahegi. => Filling entry ${first.no} first. Entry ${more.map(e => e.no).join(', ')} stays Pending. => e.no).join(', ')} Pending rahegi.`);
    return first ? { ...first, hints } : null;
  }
  const actionField = { key: 'action', label: 'Action (what you did, in English)', type: 'long', check: CHECK.text(2000) };
  const remarkField = { key: 'remark', label: 'Remark (state of the work, in English)', type: 'text', check: CHECK.text(2000) };
  let { action, remark } = plan;
  if (ui && !(action && remark)) {
    const more = await askForm('Tell me a little more', [!action && actionField, !remark && remarkField].filter(Boolean), { text: action ? `Work: ${action}` : undefined });
    action ||= more.action; remark ||= more.remark;
  }
  action ||= await askText('Action (what you did, in English):', '', 2000);
  remark ||= await askText('Remark (state of the work, in English):', '', 2000);
  let entry = { date, task: plan.task || 'New entry', action, remark };
  for (const k of ['task', 'action', 'remark']) entry[k] = oneLine(entry[k]);
  const r = await review(entry, 'user', words + `\nRemark: ${entry.remark}`);
  if (r?.verdict === 'fix') entry = { ...entry, task: oneLine(r.task), action: oneLine(r.action) }; // the remark stays the user's own
  if (ui) {
    const seen = await askForm('Is this entry correct?', [{ ...actionField, value: entry.action }, { ...remarkField, value: entry.remark }], { text: `${date}. You can change it here.`, button: 'Correct, fill it on the portal' });
    return { ...entry, ...seen, isNew: true, hints };
  }
  tell(`\nEntry (${date})\n  Action : ${entry.action}\n  Remark : ${entry.remark}`);
  if (!await yesNo('Is this correct?')) return null;
  return { ...entry, isNew: true, hints };
}
/** The matcher's suggestion for the task list: { pick: '2' | 'T', name }. */
async function suggestTask(entry, tasks) {
  if (entry.hints?.newTask) return { pick: 'T' };
  if (!team) return null;
  tell('\n[Matcher] Looking for the right task...');
  const { date, task, action, remark } = entry;
  const m = await askAgent('promot-task-matcher', { entry: { date, task, action, remark }, tasks: tasks.map((t, i) => ({ number: i + 1, ...t })) });
  if (!m || m.choice < 0 || m.choice > tasks.length) { tell('[Matcher] Could not decide. Choose the task yourself.'); return null; }
  tell(`[Matcher] ${m.choice ? `Task ${m.choice}` : 'New task (T)'}: ${m.reason}`);
  return m.choice ? { pick: String(m.choice) } : { pick: 'T', name: m.newName };
}

// ---------- one entry ----------
function today() {
  const now = new Date();
  return `${String(now.getDate()).padStart(2, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${now.getFullYear()}`;
}
async function askDate() {
  let date;
  do date = portalDate(await ask(`Date (dd-mm-yyyy, Enter = ${today()}):`) || today()); while (!date);
  return date.replaceAll('/', '-');
}
/** The start screen of the window: the same choices as the menu below. */
async function startScreen() {
  for (let values = null, errors = null; ;) {
    ui.steps(null);
    const a = await ui.ask({ type: 'home', values, errors }) ?? {};
    if (a.do === 'words' || a.do === 'git') ui.steps(STEPS, 'Entry');
    values = errors = null;
    const wrong = fields => { const bad = Object.entries(fields).filter(([k, check]) => check(String(a[k] ?? '')).error); if (!bad.length) return false; values = a; errors = Object.fromEntries(bad.map(([k, check]) => [k, check(String(a[k] ?? '')).error])); return true; };
    if (a.do === 'quit') throw new Quit();
    if (a.do === 'task') return { onlyTask: true };
    try {
      if (a.do === 'llm') await chooseLlm();
      if (a.do === 'browser') await chooseBrowser();
      if (a.do === 'folder') await chooseFolder();
      if (a.do === 'entry') {
        const hit = readEntries().find(e => e.no === a.no && e.status === 'Pending');
        if (hit && portalDate(hit.date)) return hit;
        result('bad', hit ? `The date of entry ${hit.no} is wrong: ${hit.date}. Correct it in entries.md.` : 'This entry is no longer Pending.');
      }
      if (a.do === 'words' && !wrong({ text: CHECK.text(2000) })) { const e = await entryFromWords(oneLine(a.text)); if (e) return e; }
      if (a.do === 'git' && !wrong({ date: CHECK.day })) await entryFromGit(portalDate(a.date).replaceAll('/', '-'));
      if (a.do === 'new') return { own: true, date: today(), isNew: true }; // Action and Remark are asked once the task is known
    } catch (e) {
      if (!(e instanceof Back)) throw e;
      if (a.do === 'words') values = a; // keep what the user wrote
    }
  }
}
/** A change of an entry on the start screen. Returns what is wrong, or nothing. */
function editEntry(m) {
  const old = readEntries().find(e => e.no === m.no);
  if (!old) return 'This entry was not found.';
  if (m.remove) {
    if (old.status === 'Submitted') return 'A submitted entry cannot be deleted here.';
    writeFileSync(ENTRIES, readFileSync(ENTRIES, 'utf8').split('\n').filter(l => !new RegExp(`^\\|\\s*${old.no}\\s*\\|`).test(l)).join('\n'));
    return;
  }
  if (!['Pending', 'Submitted'].includes(m.status)) return 'Choose a status: Pending or Submitted.';
  const e = {};
  for (const [k, limit] of [['task', 500], ['action', 2000], ['remark', 2000]]) {
    const c = CHECK.text(limit)(String(m[k] ?? ''));
    if (c.error) return `${k[0].toUpperCase() + k.slice(1)}: ${c.error}`;
    e[k] = c.value;
  }
  setText(m.no, e);
  setStatus(m.no, m.status);
}
async function getEntry() {
  if (ui) return startScreen();
  for (;;) {
    const pending = readEntries().filter(e => e.status === 'Pending');
    if (pending.length) {
      tell('\nEntries to fill (entries.md):');
      pending.forEach(e => tell(`  ${e.no}. ${e.date}  ${e.task}`));
    } else tell('\nThere is no Pending entry in entries.md.');
    tell('  A. Describe in your own words, the agents prepare the entry (or just type it here)\n  G. Let the agent write the entry from git\n  N. Write the entry yourself\n  T. Only create a new task (no Timesheet)');
    tell(`  L. Choose the LLM (now: ${llmName()})\n  B. Choose the browser (now: ${browserName()})\n  F. Choose the git folder (now: ${folders.folder || 'none'})`);
    const a = await ask(pending.length ? 'Entry number, A, G, N, T, L or B:' : 'A, G, N, T, L or B:');
    const hit = pending.find(e => String(e.no) === a);
    if (hit && portalDate(hit.date)) return hit;
    if (hit) tell(`  The date of entry ${hit.no} is wrong: ${hit.date}. Correct it in entries.md.`);
    if (/^a$/i.test(a) || a.split(/\s+/).length > 2) {
      const e = await entryFromWords(/^a$/i.test(a) ? await askText('Describe your work (for example: worked 6 hours on the approval matrix today, from the office):', '', 2000) : a);
      if (e) return e;
    }
    if (/^g$/i.test(a)) await entryFromGit(await askDate());
    if (/^l$/i.test(a)) await chooseLlm();
    if (/^b$/i.test(a)) await chooseBrowser();
    if (/^f$/i.test(a)) await chooseFolder();
    if (/^t$/i.test(a)) return { onlyTask: true };
    if (/^n$/i.test(a)) break;
  }
  const date = await askDate();
  let action, remark;
  do action = await ask('Action (what you did, in English):'); while (!action);
  do remark = await ask('Remark:'); while (!remark);
  return { date, action, remark, isNew: true };
}
const places = ['Office', 'Home', 'Hybrid'], states = ['WIP', 'Completed'];
const dayFields = ({ hours, workFrom, status }) => [
  { key: 'hours', label: 'How many hours?', type: 'text', value: hours ? String(Number(hours)) : '', hint: '0.5 to 8, for example 7.5', check: CHECK.dayHours },
  { key: 'workFrom', label: 'Where did you work from?', type: 'choice', options: places, value: workFrom ?? 'Office', check: CHECK.one(places) },
  { key: 'status', label: 'Task status', type: 'choice', options: states, value: status, hint: 'WIP: work goes on. Completed: work is finished.', check: CHECK.one(states) },
];
/** The whole entry in one form, written by the user with the chosen task in view. */
async function askOwn(entry, task, plan) {
  const last = readEntries().filter(e => e.task.includes(task.name)).pop();
  const { date, action, remark, ...hints } = await askForm('What did you do on this task?', [
    { key: 'date', label: 'Date', type: 'date', value: entry.date, check: CHECK.day },
    { key: 'action', label: 'Action (what you did, in English)', type: 'long', hint: 'For example: Attended the daily meeting and discussed the open points of this task.', check: CHECK.text(2000) },
    { key: 'remark', label: 'Remark (state of the work, in English)', type: 'text', hint: 'For example: In progress, or Code committed.', check: CHECK.text(2000) },
    ...dayFields({}),
  ], { rows: [['Task', task.name], ...(task.project ? [['Project', task.project]] : []), ...(task.sprint ? [['Sprint', `${task.sprint}, ${task.sprintDates.replace(/ (?=\d)/, ' to ')}`]] : []), ['Plan', plan], ...(last ? [['Last entry', `${last.date}: ${last.action}\nRemark: ${last.remark}`]] : [])], button: 'Fill in the form' });
  return { date: date.replaceAll('/', '-'), action, remark, hints, isNew: true };
}
async function fillOne(entry) {
  saveClicked = false;
  ui?.steps(entry.onlyTask ? TASK_STEPS : STEPS, entry.onlyTask ? 'New task' : 'Task');
  tell('\nOpening the task list...');
  let tasks = await openTaskList();
  if (entry.onlyTask) { await createTask(entry, tasks); return; }
  let date = portalDate(entry.date);
  const about = t => `Plan: ${t.plan} | Hours (allocated consumed): ${t.hours} | ${t.status}`;
  const plain = t => {
    const [from, to] = t.plan.match(/\d\d\/\d\d\/\d{4}/g) ?? [], [all, used] = t.hours.match(/\d+(\.\d+)?/g) ?? [];
    return from && to && all && used ? `${from} to ${to}. ${used} of ${all} hours used. ${t.status}` : about(t);
  };
  const list = () => { if (!ui) tell(tasks.map((t, i) => `  ${i + 1}. ${t.name}\n     ${about(t)}\n`).join('') + `  T. Create a new task\n  ${sprint === 'Current' ? 'P. Tasks of the previous sprint' : 'C. Tasks of the current sprint'}`); };
  const several = list => new Set(list.map(t => t.project)).size > 1; // each project has its own sprint numbers
  const detail = t => (several(tasks) ? `${t.project}. ` : '') + plain(t);
  let sprint = 'Current', numbers = { Current: several(tasks) ? 0 : currentSprint(tasks) }, problem = '', project = '', pick;
  list();
  const best = entry.own ? null : await suggestTask(entry, tasks);
  for (;;) {
    const hint = sprint === 'Current' ? best : null, other = sprint === 'Current' ? 'P' : 'C';
    const intro = entry.own ? 'Choose the task first. Then you write what you did on it.' : entry.action;
    pick = await choose(`Which task is this work for? Number, T or ${other}${hint ? ` (Enter = ${hint.pick})` : ''}:`, [...tasks.map((_, i) => String(i + 1)), 'T', other], hint?.pick, {
      title: 'Which task is this work for?', text: tasks.length ? intro : `${intro}\nYou have no task in this sprint.`, problem, label: 'Task', labels: [...tasks.map(t => t.name), 'Create a new task'], details: tasks.map(detail),
      tabs: SPRINTS.map(s => ({ value: s[0], label: `${s} sprint${numbers[s] ? ` (${numbers[s]})` : ''}`, on: s === sprint })) });
    if (pick !== other) break;
    problem = '';
    sprint = sprint === 'Current' ? 'Previous' : 'Current';
    tell(`\nOpening the tasks of the ${sprint.toLowerCase()} sprint...`);
    try { tasks = await tasksOf(sprint, project); project = tasks.project ?? project; } catch (e) { // the filter is an extra: without it the current sprint still works
      if (!(e instanceof Stop) || sprint === 'Current' || socket.readyState !== WebSocket.OPEN) throw e;
      problem = `${e.message} These are the tasks of the current sprint.`;
      if (!ui) tell(problem);
      sprint = 'Current';
      tasks = await openTaskList();
    }
    numbers[sprint] = tasks.sprint ?? (several(tasks) ? 0 : currentSprint(tasks));
    list();
  }
  let index = Number(pick) - 1;
  if (pick === 'T') {
    const made = await createTask({ ...entry, task: best?.name || entry.task }, tasks, sprint, sprint === 'Previous' ? project : '');
    if (!made) { tell('The Timesheet was not filled.'); return; }
    sprint = made.sprint;
    tasks = await tasksOf(sprint, made.project);
    index = tasks.findIndex(t => oneLine(t.name) === made.name && ofProject([t], made.project).length);
  }
  const task = tasks[index].name;
  ui?.steps(STEPS, 'Details');
  if (entry.own) entry = await askOwn(sprint === 'Previous' ? { ...entry, date: '' } : entry, tasks[index], plain(tasks[index]));
  date = portalDate(entry.date);
  if (entry.isNew) entry = addEntry({ ...entry, task });

  const said = entry.hints ?? {}; // what the user already told the planner
  let { hours, workFrom, status } = said;
  if (ui && !(hours && workFrom && status)) {
    ({ hours, workFrom, status } = await askForm('Work of that day', [
      ...dayFields({ hours, workFrom, status }),
    ], { text: `${task}, ${date}`, button: 'Fill in the form' }));
  }
  while (!hours) {
    const h = CHECK.dayHours(await ask('How many hours? (0.5 to 8):'));
    hours = h.value;
    if (h.error) tell('  ' + h.error);
  }
  workFrom ??= await choose('Work From (1=Office, 2=Home, 3=Hybrid):', places);
  status ??= await choose('Task Status (1=WIP, 2=Completed):', states);

  tell('\nFilling in the form...');
  await openTimesheet(tasks[index].at, task);
  const old = await savedOn(date);
  if (old.length) {
    if (!ui) tell(`\nNOTE: this task already has an entry for ${date}:\n` + old.map(o => '  ' + o).join('\n'));
    if (!await yesNo('Add another entry anyway?', { title: 'This day already has an entry. Add another one?', text: old.join('\n'), warn: true, yes: 'Yes, add another', no: 'No' })) return result('info', 'Skipped. Nothing was saved.');
  }
  await pickDate(date);
  await pickOption('ddlUH', hours);
  await page(v => { [...document.querySelectorAll('main input[type=radio]')].find(r => r.value === v).click(); }, workFrom === 'Hybrid' ? 'Both' : workFrom);
  await typeInto('txtTaskDetail', entry.action);
  await pickOption('ddlTaskStatus', status);
  await typeInto('txtTaskStatusRemark', entry.remark);
  await sleep(300);

  const want = { task, date, hours, workFrom, action: entry.action, status, remark: entry.remark };
  const differs = f => Object.keys(want).filter(k => k === 'task' ? !f.task.includes(task) : f[k] !== want[k]);
  let form = await readForm();
  if (differs(form).length) throw new Stop('These fields of the form were not filled correctly: ' + differs(form).join(', ') + '. Nothing was saved.');
  if (!ui) tell(`\n--- The form contains (not saved yet) ---
  Task      : ${form.task}
  Date      : ${form.date}
  Hours     : ${form.hours}
  Work From : ${form.workFrom}
  Action    : ${form.action}
  Status    : ${form.status}
  Remark    : ${form.remark}
Check it in the portal window too.`);
  ui?.steps(STEPS, 'Check and save');
  if (!await yesNo('Save on the portal?', { text: 'The form is filled in the portal window but not saved yet. Please check it.', yes: 'Yes, save', no: 'No',
    rows: [['Task', form.task], ['Date', form.date], ['Hours', form.hours], ['Work From', form.workFrom], ['Action', form.action], ['Status', form.status], ['Remark', form.remark]] })) return result('info', 'Not saved. The entry stays Pending.');
  await checkPortal();
  form = await readForm();
  if (differs(form).length) throw new Stop('The form changed in the meantime: ' + differs(form).join(', ') + '. Nothing was saved.');

  const saved = await saveForm(want);
  if (saved.saved) {
    setStatus(entry.no, 'Submitted');
    result('ok', `\nSAVED. Portal: ${saved.text.replace(/\s*OK$/, '')}\nEntry ${entry.no} is now Submitted in entries.md.`);
    await page(() => { [...document.querySelectorAll('[role=dialog] button')].find(b => b.innerText.trim() === 'OK')?.click(); });
    await sleep(1000);
  } else {
    // Never try again on its own: the entry may have been saved.
    setStatus(entry.no, 'Check portal');
    result('bad', `\nNOT SURE that it was saved. Portal: ${saved.text}\nLook in the Timesheet List yourself. Entry ${entry.no} is "Check portal" in entries.md:`
      + '\nset it to Submitted if it was saved, otherwise to Pending.');
  }
}

const loggedIn = o => location.origin === o && !['/', '/login'].includes(location.pathname) && !!document.querySelector('main');
async function login() {
  tell(`\nLog in yourself in ${browserName()} (password and CAPTCHA). Waiting up to ${LOGIN_MINUTES} minutes.\n${ui ? 'Type your password only on the portal page.' : 'Do not type your password in this window.'}`);
  ui?.guide({ title: `Log in to the portal in ${browserName()}`, steps: ['Go to the portal window that just opened.', 'Type your user name, password and CAPTCHA there yourself.', 'Come back here. It goes on by itself.'], text: `Waiting up to ${LOGIN_MINUTES} minutes. Your password is not stored anywhere.` });
  ui?.stoppable(true);
  try { await until('Login', LOGIN_MINUTES * 60, loggedIn, BASE); } finally { ui?.guide(null); ui?.stoppable(false); }
  tell('Logged in.');
}
async function main() {
  tell('=== Promot Agent ===');
  let entry = await getEntry();
  tell(`\nOpening ${browserName()}...`);
  await openBrowser();
  await login();
  for (;;) {
    await fillOne(entry);
    if (!await yesNo('\nFill another entry?')) break;
    entry = await getEntry();
  }
  tell('\nDone. Closing the browser.');
}
/** The same in the window: every end, also a failed one, leads back to the start screen. */
async function mainUi() {
  ui = await startUi({ facts: () => ({ entries: readEntries(), llm: llmName(), browser: browserName(), gitFolder: folders.folder, today: today() }), edit: editEntry, graceMs: testUrl ? 1500 : 300000, onSeen: () => process.send?.({ seen: true }) });
  process.send?.({ url: ui.url });
  console.log(`${new Date().toISOString()} started`); // the log of start.mjs
  if (testUrl) console.log('UI ' + ui.url);
  else {
    if (!browserId) throw new Stop(NO_BROWSER);
    spawn(browserExe(browserId), [`--app=${ui.url}`, '--window-size=1120,900'], { detached: true, stdio: 'ignore' }).unref();
  }
  for (;;) {
    try {
      const entry = await getEntry();
      ui.steps(entry.onlyTask ? TASK_STEPS : STEPS, 'Log in');
      if (socket?.readyState !== WebSocket.OPEN) {
        tell(`Opening ${browserName()}...`);
        await closeBrowser();
        await openBrowser();
      }
      if (!await page(loggedIn, BASE)) await login();
      await fillOne(entry);
    } catch (e) {
      if (e instanceof Quit) { console.log(`${new Date().toISOString()} ended: ${ui.why ?? 'Close'}`); return; }
      if (e instanceof Stop) console.log(`${new Date().toISOString()} stopped: ${e.message}`);
      if (e instanceof Back) result('info', 'Cancelled. Nothing was saved without your yes.');
      else if (e instanceof Stop) result('bad', e.message);
      else {
        console.log(`${new Date().toISOString()} problem: ${e.stack}`); // for whoever repairs it: the line in this program
        result('bad', `Unexpected problem: ${e.message.split('\n')[0]}\n${saveClicked ? 'Check the portal to be sure whether it was saved.' : 'Nothing was saved.'}`);
      }
    }
  }
}

let code = 0;
try { await (useUi ? mainUi : main)(); } catch (e) {
  code = 1;
  console.log('\nSTOPPED: ' + (e instanceof Stop ? e.message : 'Unexpected problem: ' + e.message));
  if (!(e instanceof Stop)) console.log('Check the Timesheet List on the portal to be sure whether it was saved.');
} finally { ui?.close(); await closeBrowser(); rl.close(); }
process.exit(code);
