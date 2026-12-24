// Runs fill.mjs against a fake portal on this computer. Never touches the real one: node program/test/run.mjs
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pageHtml = (mode, path, tasks) => `<!DOCTYPE html><html><body><mat-list-item onclick="location.href='/TaskBoard'"><i>listall</i><span>Task Board</span></mat-list-item><main></main><div role="tooltip">Task Board</div><script>
const mode=${JSON.stringify(mode)}, path=${JSON.stringify(path)}, TASKS=${JSON.stringify(tasks)}, M=document.querySelector('main');
const months=['January','February','March','April','May','June','July','August','September','October','November','December'];
// Like Angular: a list is thrown away and built anew when the choice before it changes.
const rebuild=(s,empty)=>{if(!mode.startsWith('rebuild'))return;const gap=document.createComment(''),n=s.cloneNode(true);n.removeAttribute('data-promot');if(empty)n.firstChild.textContent='';n.firstChild.onclick=s.firstChild.onclick;s.replaceWith(gap);if(mode!=='rebuild-gone')setTimeout(()=>gap.replaceWith(n),1500)};
if(path==='/'){location.replace('/login')}
if(path==='/login'){M.innerHTML='<form>Sign in</form>';if(mode!=='no-login')setTimeout(()=>location.href='/dashboard',900)}
if(path==='/dashboard')M.innerHTML='<h1>Dashboards</h1>';
if(path==='/AssignedTaskList'){
 // Like the real page: project and sprint filters, the sprints come with the project, the old rows stay for a moment after Search.
 const DATES={4:'30/11/2026 11/12/2026',5:'14/12/2026 25/12/2026',80:'30/11/2026 11/12/2026',81:'14/12/2026 25/12/2026'}, F={Project:'Select Project Name',Sprint:'Select Sprint'};
 const rows=(no,p)=>{const list=TASKS.map((t,i)=>({...t,i})).filter(t=>no?t.s===no&&t.p===p:t.s===81||t.s===5);
  document.querySelector('#list').innerHTML='<table><thead><tr>'+['Sr. No.','Project Name','Sprint No. & Name','Sprint Start Date<br>Sprint End Date','Task Name','Task Plan Start Task End Date','Hours Allocated Hours Consumed','Resource Status','Action'].map(h=>'<th><button>'+h+'</button></th>').join('')+'</tr></thead><tbody>'+list.map((t,i)=>'<tr><td>'+(i+1)+'</td><td>'+t.p+'</td><td>'+t.s+' - Support (Sprint '+t.s+')</td><td>'+DATES[t.s]+'</td><td>'+t.n+'</td><td>'+DATES[t.s]+'</td><td>16 8</td><td>WIP</td><td>'+(mode==='locked'&&no===80?'':'<button data-i="'+t.i+'"><mat-icon>post_add</mat-icon></button>')+'</td></tr>').join('')+'</tbody></table>'+(list.length?'':'0 of 0');
  document.querySelectorAll('#list td button').forEach(b=>b.onclick=()=>location.href='/TimeSheet?t='+b.dataset.i)};
 setTimeout(()=>{M.innerHTML=(mode==='no-filter'?'':Object.keys(F).map(k=>'<mat-select id="'+k+'"><div class="mat-mdc-select-trigger">'+F[k]+'</div></mat-select>').join(''))+''+(mode==='projects'?'':'<label>Sprint Start Date<input></label><label>Sprint End Date<input></label>')+'<button type="button">Search</button><div id="list"></div>';
  for(const k of mode==='no-filter'?[]:Object.keys(F))document.getElementById(k).firstChild.onclick=()=>{const o=document.createElement('div'),b=document.createElement('div');b.className='cdk-overlay-transparent-backdrop';b.onclick=()=>o.remove();o.append(b);
   for(const v of k==='Project'?[F.Project,'MPPMCL',...(mode==='projects'?['DISCOM']:[])]:document.getElementById('Project').innerText.trim()==='DISCOM'?[F.Sprint,'4 [Sprint 4]','5 [Sprint 5]']:document.getElementById('Project').innerText.trim()==='MPPMCL'?[F.Sprint,'79 [Sprint 79]','80 [Support (Sprint 80)]','81 [Support (Sprint 81)]']:[F.Sprint]){const e=document.createElement('mat-option');e.textContent=v;e.onclick=()=>{document.getElementById(k).firstChild.textContent=v;o.remove();if(k==='Sprint')M.querySelectorAll('input').forEach((x,i)=>x.value=DATES[parseInt(v)].split(' ')[i]);if(k==='Project')rebuild(document.getElementById('Sprint'),true)};o.append(e)}document.body.append(o)};
  M.querySelector(':scope>button').onclick=()=>setTimeout(()=>rows(parseInt(document.getElementById('Sprint').innerText),document.getElementById('Project').innerText.trim()),900);
  rows()},700)}
if(path==='/TimeSheet'){const task=TASKS[new URLSearchParams(location.search).get('t')].n;
 M.innerHTML='<form><mat-select name="ddlTask"><span>'+task+'</span></mat-select><mat-form-field><input name="txtTaskDate" value="23/12/2026"><button type="button">cal</button></mat-form-field><mat-select name="ddlUH"><div class="mat-mdc-select-trigger"></div></mat-select>'+['Office','Home','Both'].map((v,i)=>'<label><input type="radio" name="w" value="'+v+'"'+(i?'':' checked')+'>'+v+'</label>').join('')+'<textarea name="txtTaskDetail"></textarea><mat-select name="ddlTaskStatus"><div class="mat-mdc-select-trigger">Select Status</div></mat-select><textarea name="txtTaskStatusRemark"></textarea><button type="submit"> Save </button></form><table><tbody>'+(mode==='duplicate'?'<tr><td>1</td><td>22/12/2026</td><td>old entry</td></tr>':'')+'</tbody></table>';
 const q=n=>document.querySelector('[name="'+n+'"]'), model={};
 for(const n of ['txtTaskDetail','txtTaskStatusRemark'])q(n).addEventListener('input',e=>model[n]=e.target.value);
 const opts={ddlUH:Array.from({length:16},(_,i)=>((i+1)/2).toFixed(2)),ddlTaskStatus:['Select Status','WIP','Completed']};
 for(const n in opts)q(n).firstChild.onclick=()=>setTimeout(()=>{const o=document.createElement('div');opts[n].forEach(v=>{const e=document.createElement('mat-option');e.textContent=' '+v+' ';e.onclick=()=>{q(n).firstChild.textContent=v;o.remove()};o.append(e)});document.body.append(o)},200);
 let shown=new Date(2026,mode==='month'?12:11,1);
 q('txtTaskDate').nextSibling.onclick=()=>{const c=document.createElement('mat-calendar');const draw=()=>{c.innerHTML='<button aria-label="Previous month">p</button><button aria-label="Next month">n</button>';const [p,n]=c.children;p.onclick=()=>{shown.setMonth(shown.getMonth()-1);draw()};n.onclick=()=>{shown.setMonth(shown.getMonth()+1);draw()};
  for(let d=1;d<=new Date(shown.getFullYear(),shown.getMonth()+1,0).getDate();d++){const b=document.createElement('button');b.setAttribute('aria-label',d+' '+months[shown.getMonth()]+' '+shown.getFullYear());if(mode==='closed')b.disabled=true;b.onclick=()=>{q('txtTaskDate').value=String(d).padStart(2,'0')+'/'+String(shown.getMonth()+1).padStart(2,'0')+'/'+shown.getFullYear();c.remove()};c.append(b)}};draw();document.body.append(c)};
 const popup=(t,bs)=>{const d=document.createElement('div');d.setAttribute('role','dialog');d.innerHTML='<h2>'+t+'</h2>';for(const [n,f] of bs){const b=document.createElement('button');b.textContent=n;b.onclick=()=>{d.remove();f&&f()};d.append(b)}document.body.append(d)};
 M.querySelector('form').onsubmit=e=>{e.preventDefault();const date=mode==='wrong-popup'?'23/12/2026':q('txtTaskDate').value,h=q('ddlUH').innerText.trim();
  popup('Are you sure to save Timesheet for Date: '+date+' and Consumed Hours: '+h+' ?',[['Save',async()=>{await fetch('/save',{method:'POST',body:JSON.stringify({task,date,h,work:document.querySelector('input:checked').value,status:q('ddlTaskStatus').innerText.trim(),...model})});popup(mode==='refused'?'Something went wrong':'Record saved successfully. for Date: '+date+' and Consumed Hours: '+h,[['OK']])}],['Cancel']])}}
if(path==='/TaskBoard'){
 // Like the real board: its own filters have the same names as the form, and the first two "+" are not New Task.
 // The project is a filter of the board, disabled for a user with one project; the form does not show it.
 let P='MPPMCL';
 M.innerHTML='<mat-select name="ddlProject"'+(mode==='projects'?'':' aria-disabled="true"')+'><div class="mat-mdc-select-trigger">MPPMCL</div></mat-select><mat-select name="ddlModule"><div class="mat-mdc-select-trigger">All modules</div></mat-select>'+(mode==='no-filter'?'':'<h5>Sprint Start Date 14/12/2026</h5><h5>Sprint End Date 25/12/2026</h5>')+'<a>add_box</a><a>add_box</a>'+(mode==='no-card'?'':'<a>add_box</a>');
 const dlg=h=>{const d=document.createElement('div');d.setAttribute('role','dialog');d.innerHTML=h;document.body.append(d);return d};
 M.firstChild.firstChild.onclick=()=>{const o=document.createElement('div'),b=document.createElement('div');b.className='cdk-overlay-transparent-backdrop';b.onclick=()=>o.remove();o.append(b);for(const v of ['MPPMCL','DISCOM']){const e=document.createElement('mat-option');e.textContent=v;e.onclick=()=>{M.firstChild.firstChild.textContent=v;o.remove();setTimeout(()=>{P=v},700)};o.append(e)}document.body.append(o)};
 const plus=M.querySelectorAll('a');
 plus[1].onclick=()=>{const d=dlg('New Activity <a>close</a>');d.querySelector('a').onclick=()=>d.remove()};
 const form=()=>{const D=P==='DISCOM',sel=(n,v)=>'<mat-select name="'+n+'"><div class="mat-mdc-select-trigger">'+v+'</div></mat-select>';
  const d=dlg('<a>New Task</a><input name="txtTaskName" maxlength="250">'+sel('ddlResource','User One')+sel('ddlSprint',D?'5 [Sprint 5]':'81 [Sprint 81]')+sel('ddlModule',D?'Billing':'Finance')+sel('ddlActivity','UAT')+(mode==='no-type'?'':sel('ddlTaskType',mode==='empty'?'Development':'Select Task Type'))+'<div contenteditable="true"></div><input type="number" name="txtHoursAlligned">'+sel('ddlPriority','')+'<div><input name="start"><input name="end"><button type="button">cal</button></div><button type="submit">save<br>Save &amp; Close</button>');
  const q=n=>d.querySelector('[name="'+n+'"]'), model={};
  for(const n of ['txtTaskName','txtHoursAlligned'])q(n).addEventListener('input',e=>model[n]=e.target.value);
  const opts={ddlModule:D?['Billing','Metering']:['Finance','Payroll'],ddlActivity:['UAT','Testing'],ddlSprint:D?['Select Sprint','4 [Sprint 4]','5 [Sprint 5]']:['Select Sprint','79 [Sprint 79]','80 [Sprint 80]','81 [Sprint 81]'],ddlTaskType:['Select Task Type','Requirement Gathering','Design','Development','Review','Testing'],ddlPriority:['','High','Low','Medium']};
  if(mode==='no-type')delete opts.ddlTaskType;
  for(const n in opts)q(n).firstChild.onclick=()=>{const o=document.createElement('div');const b=document.createElement('div');b.className='cdk-overlay-transparent-backdrop';b.onclick=()=>o.remove();o.append(b);opts[n].forEach(v=>{const e=document.createElement('mat-option');e.textContent=v;e.onclick=()=>{q(n).firstChild.textContent=v;o.remove();if(n==='ddlModule')rebuild(q('ddlActivity'))};o.append(e)});document.body.append(o)};
  q('end').nextSibling.onclick=()=>{const c=document.createElement('mat-calendar');const p=dlg('');p.append(c);let n=0,shown=new Date(2026,11,1);const draw=()=>{c.innerHTML='<button aria-label="Previous month">p</button><button aria-label="Next month">n</button>';c.children[0].onclick=()=>{shown.setMonth(shown.getMonth()-1);draw()};c.children[1].onclick=()=>{shown.setMonth(shown.getMonth()+1);draw()};
   for(let k=1;k<=new Date(shown.getFullYear(),shown.getMonth()+1,0).getDate();k++){const b=document.createElement('button');b.setAttribute('aria-label',k+' '+months[shown.getMonth()]+' '+shown.getFullYear());b.onclick=()=>{q(n++?'end':'start').value=String(k).padStart(2,'0')+'/'+String(shown.getMonth()+1).padStart(2,'0')+'/'+shown.getFullYear();if(n===2)p.remove()};c.append(b)}};draw()};
  d.querySelector('[type=submit]').onclick=async()=>{const t=n=>q(n)?.innerText.trim()??'';
   if(mode!=='task-refused'){await fetch('/task',{method:'POST',body:JSON.stringify({...model,...(D?{project:P}:{}),...(t('ddlSprint')[1]==='1'?{}:{sprint:t('ddlSprint')}),module:t('ddlModule'),activity:t('ddlActivity'),type:t('ddlTaskType'),priority:t('ddlPriority'),desc:d.querySelector('[contenteditable]').innerText.trim(),start:q('start').value,end:q('end').value})});d.remove()}
   dlg(mode==='task-refused'?'Hours exceed the limit':'Task saved successfully')}};
 if(plus[2])plus[2].onclick=form; if(mode==='no-card')setTimeout(form,9000)}
</script></body></html>`;
const ENTRIES = `# x\n\n| # | Date | Task | Action | Remark | Status |\n|---|---|---|---|---|---|\n| 1 | 21-12-2026 | Old | a | r | Submitted |\n| 2 | 22-12-2026 | Self approval | Started "rule" & <script> ₹5 | In progress | Pending |\n`;
const common = ['2', '2', '8', '1', '1'];
const want = { task: 'Approval rules', date: '22/12/2026', h: '8.00', work: 'Office', status: 'WIP', txtTaskDetail: 'Started "rule" & <script> ₹5', txtTaskStatusRemark: 'In progress' };
const newTask = { txtTaskName: 'Self approval', txtHoursAlligned: '16', module: 'Finance', activity: 'UAT', type: 'Development', priority: 'Medium', desc: 'Started "rule" & <script> ₹5', start: '22/12/2026', end: '02/01/2027' };
const cases = [
  ['saves an entry', 'ok', [...common, 'yes', 'no'], [want], '2=Submitted'],
  ['new task with the dates of the sprint', 'ok', ['T', '', '', 'Other', '', 'd', '1', '', '', '3', 'yes', 'no'], [{ ...newTask, txtTaskName: 'Other', desc: 'd', txtHoursAlligned: '1', start: '14/12/2026', end: '25/12/2026' }], '2=Pending'],
  ['answer no saves nothing', 'ok', [...common, 'no', 'no'], [], '2=Pending'],
  ['other month, hybrid, 7.5 hours, bad answers', 'month', ['1', '2', '9', '2', '20', '7.5', '3', '2', 'yes', 'no'], [{ ...want, h: '7.50', work: 'Both', status: 'Completed' }], '2=Submitted'],
  ['new entry', 'ok', ['n', '31-02-2026', '22/12/2026', 'Did | this', 'Done', ...common.slice(1), 'yes', 'no'], [{ ...want, txtTaskDetail: 'Did / this', txtTaskStatusRemark: 'Done' }], '2=Pending 3=Submitted'],
  ['duplicate, stop', 'duplicate', [...common, 'no', 'no'], [], '2=Pending'],
  ['popup shows another date', 'wrong-popup', [...common, 'yes', 'no'], [], '2=Pending'],
  ['date closed in the calendar', 'closed', [...common, 'yes', 'no'], [], '2=Pending'],
  ['portal answer unclear, no second try', 'refused', [...common, 'yes', 'no'], [want], '2=Check portal'],
  ['agent writes the entry from git', 'ok', ['g', '22-12-2026', '3', ...common.slice(1), 'yes', 'no'], [{ ...want, txtTaskDetail: 'From git', txtTaskStatusRemark: 'Code committed' }], '2=Pending 3=Submitted'],
  ['agent finds nothing new', 'ok', ['G', '01-12-2026', ...common, 'yes', 'no'], [want], '2=Submitted'],
  ['new task, then its timesheet', 'ok', ['2', 'T', '', '', '', '', '', '0', '16', '22-12-2026', '02-01-2027', '3', 'yes', '8', '1', '1', 'yes', 'no'], [newTask, { ...want, task: 'Self approval' }], '2=Submitted'],
  ['only a new task, other choices, no tasks before', 'empty', ['T', '2', '2', 'My task', '9', 'tester', 'What it is', '8', '23-12-2026', '22-12-2026', '23-12-2026', '23-12-2026', '1', 'yes', 'no'], [{ ...newTask, txtTaskName: 'My task', txtHoursAlligned: '8', module: 'Payroll', activity: 'Testing', type: 'Testing', priority: 'High', desc: 'What it is', start: '23/12/2026', end: '23/12/2026' }], '2=Pending'],
  ['new task, answer no', 'ok', ['2', 'T', '', '', '', '', '', '16', '22-12-2026', '23-12-2026', '3', 'no', 'no'], [], '2=Pending'],
  ['new task with a name that exists', 'ok', ['T', '', '', 'approval RULES', 'Other', '1', 'd', '1', '22-12-2026', '23-12-2026', '3', 'no', 'no'], [], '2=Pending'],
  ['portal refuses the new task', 'task-refused', ['2', 'T', '', '', '', '', '', '16', '', '', '3', 'yes', 'no'], [], '2=Pending'],
  ['user opens the form themselves', 'no-card', ['T', '', '', 'Other', '3', 'd', '1', '22-12-2026', '23-12-2026', '3', 'yes', 'no'], [{ ...newTask, txtTaskName: 'Other', type: 'Requirement Gathering', desc: 'd', txtHoursAlligned: '1', end: '23/12/2026' }], '2=Pending'],
  ['team: git entry in own words', 'ok', ['A', 'git se kal ki entry, 6 ghante, ghar se', '', 'yes', 'no'], [{ ...want, h: '6.00', work: 'Home', txtTaskDetail: 'From git', txtTaskStatusRemark: 'Code committed' }], '2=Pending 3=Submitted'],
  ['team: reviewer corrects the writer', 'ok', ['purana git kaam bharo', '', 'yes', 'no'], [{ ...want, date: '21/12/2026', h: '6.00', work: 'Home', txtTaskDetail: 'Right text', txtTaskStatusRemark: 'Code committed' }], '2=Pending 3=Submitted'],
  ['team: asks back, described work, user picks another task', 'ok', ['aaj kaam kiya hai', 'meeting ki', 'yes', '1', 'yes', 'no'], [{ task: 'Unit Testing on Release', date: '22/12/2026', h: '2.00', work: 'Office', status: 'Completed', txtTaskDetail: 'Attended a / meeting', txtTaskStatusRemark: 'Done' }], '2=Pending 3=Submitted'],
  ['team: new task and timesheet, impossible hours asked again', 'ok', ['meeting ki 30 ghante', 'yes', '', '', '', '', '', '', '4', '22-12-2026', '23-12-2026', '1', 'yes', '1.5', 'yes', 'no'], [{ ...newTask, txtTaskName: 'Meetings', txtHoursAlligned: '4', priority: 'High', desc: 'Attended a | meeting', end: '23/12/2026' }, { task: 'Meetings', date: '22/12/2026', h: '1.50', work: 'Office', status: 'Completed', txtTaskDetail: 'Attended a / meeting', txtTaskStatusRemark: 'Done' }], '2=Pending 3=Submitted'],
  ['team: reviewer cannot change the remark of the user', 'ok', ['meeting ki, sudhaar karo', 'yes', '1', 'yes', 'no'], [{ task: 'Unit Testing on Release', date: '22/12/2026', h: '2.00', work: 'Office', status: 'Completed', txtTaskDetail: 'Joined a meeting', txtTaskStatusRemark: 'Done' }], '2=Pending 3=Submitted'],
  ['team: only a new task in own words', 'ok', ['ek naya task banao', '', '', '', '', '', 'yes', 'no'], [{ ...newTask, txtTaskName: 'Payment module', txtHoursAlligned: '12', type: 'Requirement Gathering', priority: 'High', desc: 'Work on payments', end: '24/12/2026' }], '2=Pending'],
  ['team: duplicate or not understood saves nothing', 'ok', ['meeting ki dubara wali', 'no', 'yeh broken hai na', '2', '2', '8', '1', '1', 'no', 'no'], [], '2=Pending'],
  ['llm: Ollama, chosen in the menu', 'ok', ['L', '4', '2', 'git se entry', '', 'yes', 'no'], [{ ...want, h: '6.00', work: 'Home', txtTaskDetail: 'From git', txtTaskStatusRemark: 'Code committed' }], '2=Pending 3=Submitted', { ollama: true, llm: 'ollama qwen', asked: ['promot-planner', 'promot-planner', 'promot-entry-writer', 'promot-reviewer', 'promot-task-matcher'] }],
  ['llm: other API without schema support', 'ok', ['L', '5', 'http://evil.example/v1', 'l', '5', 'URL/v1/', 'gpt-x', 'git se entry', '', 'yes', 'no'], [{ ...want, h: '6.00', work: 'Home', txtTaskDetail: 'From git', txtTaskStatusRemark: 'Code committed' }], '2=Pending 3=Submitted', { noSchema: true, llm: 'other gpt-x', asked: ['promot-planner', 'promot-planner', 'promot-entry-writer', 'promot-reviewer', 'promot-task-matcher'] }],
  ['llm: no key, no answer, weak model refused: Claude stays', 'ok', ['L', '2', 'yes', 'L', '2', 'no', 'L', '5', 'URL/dead', 'L', '5', 'URL/v1', '2', 'no', 'l', '', ...common, 'no', 'no'], [], '2=Pending', { weak: true, llm: '', asked: ['promot-planner'] }],
  ['llm: saved choice stops working', 'ok', ['git se entry', 'N', '22-12-2026', 'Did this', 'Done', '2', '8', '1', '1', 'yes', 'no'], [{ ...want, txtTaskDetail: 'Did this', txtTaskStatusRemark: 'Done' }], '2=Pending 3=Submitted', { dead: true, llm: 'other gpt-x', asked: [] }],
  ['previous sprint, back to the current, previous again', 'ok', ['2', 'P', 'c', 'P', '2', '8', '1', '1', 'yes', 'no'], [{ ...want, task: 'Report of sprint 80' }], '2=Submitted'],
  ['previous sprint is closed: back to the current tasks', 'locked', ['2', 'P', ...common.slice(1), 'yes', 'no'], [want], '2=Submitted'],
  ['window input ends', 'ok', [...common], [], '2=Pending'],
];
// Stands in for the agents: started like the Claude CLI, and behind the fake LLM servers. Answers by key words.
const AGENT = `import { readFileSync } from 'node:fs'; const [, , what] = process.argv;
const q = JSON.parse(readFileSync(0, 'utf8')), say = o => console.log(JSON.stringify({ structured_output: o }));
const none = { intent: 'described', question: null, date: null, task: null, action: null, remark: null, hours: null, workFrom: null, status: null, role: null, newTask: false, taskHours: null, start: null, end: null, priority: null };
if (what === 'promot-entry-writer') say(q.date === '01-12-2026' ? { entries: [], reason: 'kuch naya nahi' } : { entries: [{ task: 'Git task', action: q.date === '21-12-2026' ? 'Wrong text' : 'From git', remark: 'Code committed' }], reason: 'naya kaam' });
else if (what === 'promot-planner') {
  const w = q.userWords;
  if (/user support kiya/.test(w)) say({ ...none, date: '22-12-2026', task: 'Support', action: 'Supported users', hours: q.weak ? 8 : 3, workFrom: 'Office', status: 'Completed' });
  else if (/broken/.test(w)) console.log('no json');
  else if (/git/.test(w)) say({ ...none, intent: 'git', date: /purana/.test(w) ? '21-12-2026' : '22-12-2026', hours: 6, workFrom: 'Home', status: 'WIP' });
  else if (/naya task/.test(w)) say({ ...none, intent: 'new_task', task: 'Payment module', action: 'Work on payments', role: 'BA', taskHours: 12, start: '22-12-2026', end: '24-12-2026', priority: 'High' });
  else if (/meeting/.test(w)) say({ ...none, date: '22-12-2026', task: 'Team meeting', action: 'Attended a | meeting', remark: 'Done', hours: /30/.test(w) ? 30 : 2, workFrom: 'Office', status: 'Completed' });
  else say({ ...none, intent: 'unclear', question: 'What did you work on?' });
} else if (what === 'promot-reviewer') {
  if (/sudhaar/.test(q.userWords ?? '')) say({ verdict: 'fix', duplicateOf: null, task: 'Team meeting', action: 'Joined a meeting', remark: 'Code committed', reason: 'galat tha' });
  else if (q.action === 'Wrong text') say({ verdict: 'fix', duplicateOf: null, task: 'Git task', action: 'Right text', remark: 'Code committed', reason: 'galat tha' });
  else if (/dubara/.test(q.userWords ?? '')) say({ verdict: 'duplicate', duplicateOf: 1, task: null, action: null, remark: null, reason: 'pehle se hai' });
  else say({ verdict: 'ok', duplicateOf: null, task: null, action: null, remark: null, reason: 'sahi hai' });
} else say(/meeting/.test(q.entry.action) ? { choice: 0, newName: 'Meetings', reason: 'koi task nahi' } : { choice: 2, newName: null, reason: 'wahi vishay' });`;
// The same program through its window: [what must be on screen, the answer]. BACK: "Back to start". EDIT: a row is changed.
const BACK = Symbol('back'), EDIT = Symbol('edit'), CLOSE = Symbol('close'), STOP = Symbol('stop');
const day = { hours: '8', workFrom: 'Office', status: 'WIP' };
const taskForm = { name: 'Self approval', role: 'Developer', description: 'Started "rule" & <script> ₹5', hours: '16', start: '22-12-2026', end: '02-01-2027' };
const quit = ['home', { do: 'quit' }];
const entry2 = ['home', { do: 'entry', no: 2 }];
// A second browser of this computer, when there is one.
const OTHER = existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe') ? 'chrome' : 'edge';
const uiCases = [
  ['window: saves an entry, a wrong hour is asked again', 'ok', [entry2, ['Which task', '2'], ['Work of that', { ...day, hours: '9' }], ['0.5 to 8', day], ['Save on', true], ['ok:SAVED', { do: 'quit' }]], [want], '2=Submitted'],
  ['window: no, then back, saves nothing', 'ok', [entry2, ['Which task', '2'], ['Work of that', day], ['Save on', false], ['info:stays Pending', { do: 'entry', no: 2 }], ['Which task', BACK], ['info:Cancelled', { do: 'quit' }]], [], '2=Pending'],
  ['window: own form, wrong date, duplicate day', 'duplicate', [['home', { do: 'new' }], ['Choose the task first', '2'], ['"Approval rules"', { ...day, date: '31-02-2026', action: 'Did | this', remark: '' }], ['valid date', { ...day, date: '22-12-2026', action: 'Did | this', remark: 'Done' }], ['already has', true], ['Save on', true], quit], [{ ...want, txtTaskDetail: 'Did / this', txtTaskStatusRemark: 'Done' }], '2=Pending 3=Submitted'],
  ['window: own form, back at the text saves no entry', 'ok', [['home', { do: 'new' }], ['Choose the task first', '2'], ['What did you do', BACK], ['info:Cancelled', { do: 'quit' }]], [], '2=Pending'],
  ['window: a closed date leads back, not to the end', 'closed', [entry2, ['Which task', '1'], ['Work of that', day], ['bad:closed in the calendar', { do: 'entry', no: 2 }], ['Which task', BACK], quit], [], '2=Pending'],
  ['window: unclear answer of the portal', 'refused', [entry2, ['Which task', '2'], ['Work of that', day], ['Save on', true], ['bad:NOT SURE', { do: 'entry', no: 2 }], ['bad:no longer Pending', { do: 'quit' }]], [want], '2=Check portal'],
  ['window: new task, then its timesheet', 'ok', [entry2, ['Which task', 'T'], ['module first', '1'], ['New task: Activity', '1'], ['Finance', { ...taskForm, name: 'approval RULES', end: '01-12-2026' }], ['cannot be before', { ...taskForm, name: 'approval RULES' }], ['already exists', taskForm], ['New task: Priority', '3'], ['task on the portal', true], ['Work of that', day], ['Save on', true], quit], [newTask, { ...want, task: 'Self approval' }], '2=Submitted'],
  ['window: free words, the text changed by the user', 'ok', [['home', { do: 'words', text: 'aaj kaam kiya hai' }], ['What did you work', { more: 'meeting ki' }], ['entry correct', { action: 'Attended two meetings', remark: 'Done' }], ['Which task', '1'], ['Save on', true], quit], [{ task: 'Unit Testing on Release', date: '22/12/2026', h: '2.00', work: 'Office', status: 'Completed', txtTaskDetail: 'Attended two meetings', txtTaskStatusRemark: 'Done' }], '2=Pending 3=Submitted'],
  ['window: git entry, a row changed on the start screen', 'ok', [['home', { do: 'git', date: '22-12-2026' }], ['ok:New entry 3', EDIT, { no: 3, task: 'Better', action: 'Better | text', remark: 'Fine', status: 'Pending' }], ['home', { do: 'entry', no: 3 }], ['Which task', '2'], ['Work of that', day], ['Save on', true], quit], [{ ...want, txtTaskDetail: 'Better / text', txtTaskStatusRemark: 'Fine' }], '2=Pending 3=Submitted'],
  ['window: chooses an LLM', 'ok', [['home', { do: 'llm' }], ['Which LLM', 'ollama'], ['Which model', 'qwen'], ['ok:qwen', { do: 'quit' }]], [], '2=Pending', { llm: 'ollama qwen', asked: ['promot-planner'] }],
  ['window: another browser, kept and used', 'ok', [['home', { do: 'browser' }], ['Which browser', OTHER], ['ok:now opens in', { do: 'entry', no: 2 }], ['Which task', '2'], ['Work of that', day], ['"at":4', true], quit], [want], '2=Submitted', { browser: OTHER }],
  ['window: an entry is deleted, a submitted one is not', 'ok', [['home', EDIT, { no: 2, remove: true }, { no: 1, remove: true }], quit], [], ''],
  ['window: own form for a task of the previous sprint', 'ok', [['home', { do: 'new' }], ['Current sprint (81)', 'P'], ['Previous sprint (80)', '1'], ['30/11/2026 to 11/12/2026', { ...day, date: '22-12-2026', action: 'Did this', remark: 'Done' }], ['Save on', true], quit], [{ ...want, task: 'Older work', txtTaskDetail: 'Did this', txtTaskStatusRemark: 'Done' }], '2=Pending 3=Submitted'],
  ['window: no sprint filter on the portal', 'no-filter', [entry2, ['Which task', 'P'], ['Sprint filter was not found', '2'], ['Work of that', day], ['Save on', true], quit], [want], '2=Submitted'],
  ['window: new task without the sprint filter goes into the current sprint', 'no-filter', [['home', { do: 'task' }], ['module first', 'P'], ['Sprint filter was not found', '1'], ['New task: Activity', '1'], ['"value":"25-12-2026"', taskForm], ['New task: Priority', '3'], ['task on the portal', true], quit], [newTask], '2=Pending'],
  ['window: new task in the previous sprint, a name that is there is refused', 'ok', [entry2, ['Which task', 'T'], ['module first', 'P'], ['module first', 'C'], ['module first', 'P'], ['Previous sprint","on":true', '1'], ['New task: Activity', '1'], ['from the sprint: 30-11-2026 to 11-12-2026', { ...taskForm, name: 'OLDER work' }], ['already exists', taskForm], ['New task: Priority', '3'], ['80 [Sprint 80]', true], ['Work of that', day], ['Save on', true], quit], [{ ...newTask, sprint: '80 [Sprint 80]' }, { ...want, task: 'Self approval' }], '2=Submitted'],
  ['window: two projects, project before module, its own sprints, same name in the other project', 'projects', [['home', { do: 'task' }], ['New task: Project', '2'], ['Project: DISCOM', 'P'], ['Project: DISCOM', '2'], ['New task: Activity', '1'], ['"value":"30-11-2026"', { ...taskForm, name: 'Old bills' }], ['already exists', { ...taskForm, name: 'Older work' }], ['New task: Priority', '3'], ['["Project","DISCOM"]', true], ['ok:NEW TASK', { do: 'quit' }]], [{ ...newTask, txtTaskName: 'Older work', module: 'Metering', project: 'DISCOM', sprint: '4 [Sprint 4]' }], '2=Pending'],
  ['window: two projects, new task and timesheet, then the previous sprint', 'projects', [entry2, ['DISCOM. 14/12', 'T'], ['New task: Project', '2'], ['Project: DISCOM', '1'], ['New task: Activity', '1'], ['5 [Sprint 5]', { ...taskForm, name: 'Approval rules' }], ['New task: Priority', '3'], ['task on the portal', true], ['Work of that', day], ['Save on', false], ['info:stays Pending', { do: 'entry', no: 2 }], ['Which task', 'P'], ['Which project', '2'], ['Old bills', '1'], ['Work of that', day], ['Save on', true], quit], [{ ...newTask, txtTaskName: 'Approval rules', module: 'Billing', project: 'DISCOM', sprint: '5 [Sprint 5]' }, { ...want, task: 'Old bills' }], '2=Submitted'],
  ['window: the portal builds its lists anew', 'rebuild', [entry2, ['Which task', 'P'], ['Previous sprint (80)', 'T'], ['module first', '2'], ['New task: Activity', '1'], ['80 [Sprint 80]', taskForm], ['New task: Priority', '3'], ['task on the portal', false], ['info:not created', { do: 'quit' }]], [], '2=Pending'],
  ['window: a list of the portal is gone', 'rebuild-gone', [entry2, ['Which task', 'T'], ['module first', '2'], ['bad:"Activity" was not found', { do: 'quit' }]], [], '2=Pending'],
  ['window: new task without a Task Type', 'ok', [['home', { do: 'task' }], ['module first', '1'], ['New task: Activity', '1'], ['from the sprint: 14-12-2026 to 25-12-2026', { ...taskForm, role: 'Leave empty' }], ['New task: Priority', '3'], ['["Task Type","Not set"]', true], ['ok:NEW TASK', { do: 'quit' }]], [{ ...newTask, type: 'Select Task Type' }], '2=Pending'],
  ['window: the Task Type list of the portal is gone', 'no-type', [['home', { do: 'task' }], ['module first', '1'], ['New task: Activity', '1'], ['Leave empty', taskForm], ['New task: Priority', '3'], ['["Task Type","Not set"]', true], ['ok:NEW TASK', { do: 'quit' }]], [{ ...newTask, type: '' }], '2=Pending'],
  ['window: project folder for git: not a repository, a wrong path, then a project', 'ok', [['home', { do: 'folder' }], ['work (all projects)', 'O'], ['not in a git repository', 'W'], ['Path of the folder', { path: 'work' }], ['whole path', '2'], ['ok:now reads', { do: 'git', date: '22-12-2026' }], ['ok:New entry 3', { do: 'quit' }]], [], '2=Pending 3=Pending', { folder: 'one' }],
  ['window: closed in the middle', 'ok', [entry2, ['Which task', '2'], ['Work of that', day], ['Save on', CLOSE]], [], '2=Pending'],
  ['window: waiting for the login is stopped', 'no-login', [entry2, ['busy', STOP], ['info:Cancelled', { do: 'quit' }]], [], '2=Pending'],
];
/** Answers the window's questions like its page does. Returns what went wrong. */
async function useWindow(url, steps) {
  const { origin, searchParams } = new URL(url), key = searchParams.get('k');
  const post = (path, body, k = key) => fetch(origin + path, { method: 'POST', headers: { 'x-key': k }, body: JSON.stringify(body) }).then(r => r.status);
  const html = await fetch(url);
  if (html.status !== 200 || !/script-src 'nonce-/.test(html.headers.get('content-security-policy'))) return 'page';
  const foreign = await new Promise(ok => request(url, { headers: { host: 'evil.example' } }, r => { r.resume(); ok(r.statusCode); }).end());
  if ((await fetch(origin + '/')).status !== 403 || (await fetch(origin + '/events?k=x')).status !== 403 || foreign !== 403 || await post('/answer', { id: 1, value: { do: 'quit' } }, 'x') !== 403) return 'open to others';
  const leave = new AbortController(), events = await fetch(`${origin}/events?k=${key}`, { signal: leave.signal });
  let buffer = '', last = 0;
  steps = [...steps];
  try {
    for await (const part of events.body.pipeThrough(new TextDecoderStream())) {
      buffer += part;
      for (let i; (i = buffer.indexOf('\n\n')) >= 0;) {
        const s = JSON.parse(buffer.slice(6, i));
        buffer = buffer.slice(i + 2);
        if (!steps.length) continue;
        const [seen, a, change, refused = { ...change, action: '' }] = steps[0];
        if (a === STOP) { if (s.canStop && !s.prompt) { steps.shift(); await post('/stop', {}); } continue; }
        if (!s.prompt || s.prompt.id === last) continue;
        const screen = [s.prompt.type, s.notice && `${s.notice.kind}:${s.notice.text}`, s.notice?.text && `${s.notice.kind}:${s.notice.text.slice(s.notice.text.indexOf(seen.split(':')[1]))}`, JSON.stringify(s.prompt), JSON.stringify(s.steps)].join('\n');
        if (!screen.includes(seen)) { leave.abort(); return `expected "${seen}", got ${screen}`; }
        steps.shift();
        if (a === CLOSE) { leave.abort(); return ''; }
        if (a === EDIT) {
          if (await post('/edit', { id: s.prompt.id, ...refused }) !== 422 || await post('/edit', { id: s.prompt.id, ...change }) !== 204) return 'edit';
          const [, next] = steps.shift();
          last = s.prompt.id;
          await post('/answer', { id: last, value: next });
          continue;
        }
        last = s.prompt.id;
        await post('/answer', a === BACK ? { id: last, back: true } : { id: last, value: a });
        if (s.prompt.type !== 'home' && await post('/answer', { id: last, value: true }) !== 409) return 'double click';
      }
    }
  } catch (e) { if (e.name !== 'AbortError' && steps.length) return e.message; }
  return steps.length ? `${steps.length} steps left` : '';
}
let failed = 0;
/** A repository with two projects, a commit of today in each, and an open change in the second. */
function makeRepo(dir) {
  const work = join(dir, 'work'), git = (...a) => execFileSync('git', ['-C', work, ...a], { stdio: 'ignore', windowsHide: true });
  mkdirSync(join(dir, 'plain'));
  for (const p of ['one', 'two']) { mkdirSync(join(work, p), { recursive: true }); writeFileSync(join(work, p, 'pom.xml'), '<project/>'); }
  git('init', '-q'); git('config', 'user.name', 'Test User'); git('config', 'user.email', 'test@example.test'); git('config', 'commit.gpgsign', 'false');
  for (const p of ['one', 'two']) { writeFileSync(join(work, p, 'work.txt'), `made in ${p}\n`); git('add', p); git('commit', '-q', '-m', `Work on ${p}`); }
  writeFileSync(join(work, 'two', 'work.txt'), 'open change\n');
  return work;
}
/** git-work.mjs shows only the chosen project, or all of the repository. */
function gitWorkWrong(work) {
  const read = folder => execFileSync(process.execPath, [join(here, '..', 'git-work.mjs')], { env: { ...process.env, PROMOT_GIT_FOLDER: folder }, encoding: 'utf8', windowsHide: true });
  const one = read(join(work, 'one')), two = read(join(work, 'two')), all = read(work);
  if (!/DAY: 1\n/.test(one) || !/DAY: 0 \(all uncommitted: 0\)/.test(one) || !one.includes('made in one') || /two/.test(one)) return 'git-work one: ' + one;
  if (!two.includes('open change') || !two.includes('M work.txt') || /made in one|Work on one/.test(two)) return 'git-work two: ' + two;
  if (!/DAY: 2\n/.test(all) || !all.includes('M two/work.txt')) return 'git-work all: ' + all;
  return '';
}
async function run([name, mode, answers, wantSaved, wantStatus, ai = {}], windowed) {
  const asked = [];
  const saved = [], tasks = mode === 'empty' ? [] : [{ n: 'Older work', s: 80 }, { n: 'Unit Testing on Release', s: 81 }, { n: 'Approval rules', s: 81 }, { n: 'Report of sprint 80', s: 80 }, ...(mode === 'projects' ? [{ n: 'Meter reading', s: 5, p: 'DISCOM' }, { n: 'Old bills', s: 4, p: 'DISCOM' }] : [])].map(t => ({ p: 'MPPMCL', ...t }));
  const server = createServer((q, r) => {
    if (/^\/(v1|api)\//.test(q.url)) { // fake LLMs: an OpenAI-like API and Ollama
      const json = (o, code = 200) => { r.statusCode = code; r.end(JSON.stringify(o)); };
      if (q.url === '/v1/models') return json({ data: ['gpt-x', 'models/gemini-x', 'text-embedding-x'].map(id => ({ id })) });
      if (q.url === '/api/tags') return json({ models: [{ name: 'nomic', capabilities: ['embedding'] }, { name: 'llama', capabilities: ['completion'] }, { name: 'qwen', capabilities: ['completion'] }] });
      let b = ''; q.on('data', d => { b += d; }); q.on('end', () => {
        const o = JSON.parse(b), own = q.url === '/api/chat';
        if (ai.noSchema && o.response_format) return json({ error: { message: 'no schema' } }, 400);
        if (own ? !(o.format?.properties && o.options.num_ctx >= 4096) : !o.model) return json({}, 500);
        const agent = /^Agent: (\S+)/.exec(o.messages[0].content)[1];
        asked.push(agent);
        const p = spawn(process.execPath, [join(dir, 'agent.mjs'), agent]);
        let out = ''; p.stdout.on('data', d => { out += d; });
        p.on('close', () => { const content = JSON.stringify(JSON.parse(out).structured_output); json(own ? { message: { content } } : { choices: [{ message: { content: 'Here it is:\n```json\n' + content + '\n```' } }] }); });
        p.stdin.end(JSON.stringify({ ...JSON.parse(o.messages[1].content), weak: ai.weak }));
      });
      return;
    }
    if (q.url.startsWith('/dead')) { r.statusCode = 404; r.end(); return; }
    if (q.method === 'POST') { let b = ''; q.on('data', d => { b += d; }); q.on('end', () => { const o = JSON.parse(b); saved.push(o); if (q.url === '/task') tasks.push({ n: o.txtTaskName, s: o.sprint ? parseInt(o.sprint) : 81, p: o.project ?? 'MPPMCL' }); r.end('ok'); }); return; }
    r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(pageHtml(mode, q.url.split('?')[0], tasks));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const dir = mkdtempSync(join(tmpdir(), 'promot-test-'));
  const file = join(dir, 'entries.md');
  writeFileSync(file, ENTRIES);
  writeFileSync(join(dir, 'agent.mjs'), AGENT);
  const base = `http://127.0.0.1:${server.address().port}`, llmFile = join(dir, 'llm.json');
  if (ai.dead) writeFileSync(llmFile, JSON.stringify({ provider: 'other', model: 'gpt-x', url: base + '/dead' }));
  const env = { ...process.env, PROMOT_TEST_LLM: llmFile, PROMOT_TEST_OLLAMA: base };
  delete env.OPENAI_API_KEY;
  const work = ai.folder && makeRepo(dir);
  if (work) Object.assign(env, { PROMOT_TEST_FOLDER: work, PROMOT_TEST_BROWSE: join(dir, 'plain') });
  if (windowed) env.PROMOT_TEST_UI = '1'; else answers = answers.map(a => a.replace(/^URL/, base));
  const p = spawn(process.execPath, [join(here, '..', 'fill.mjs')], { env: { ...env, PROMOT_TEST_URL: `http://127.0.0.1:${server.address().port}`, PROMOT_TEST_ENTRIES: file, PROMOT_TEST_AGENT: join(dir, 'agent.mjs') } });
  let out = '';
  p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
  const ended = new Promise(r => p.on('close', r));
  let wrong = '';
  if (windowed) {
    let url;
    for (let i = 0; i < 100 && !(url = /UI (\S+)/.exec(out)?.[1]); i++) await new Promise(r => setTimeout(r, 100));
    const late = setTimeout(() => { wrong ||= 'too slow'; p.kill(); }, 90000);
    const w = url ? await useWindow(url, answers) : 'no window';
    wrong ||= w;
    if (w) p.kill();
    await ended;
    clearTimeout(late);
  } else { p.stdin.end(answers.join('\n') + '\n'); await ended; }
  const status = readFileSync(file, 'utf8').split('\n').filter(l => /^\| [2-9]/.test(l)).map(l => l.split('|')[1].trim() + '=' + l.split('|')[6].trim()).join(' ');
  let chosen = ''; try { const c = JSON.parse(readFileSync(llmFile, 'utf8')); chosen = `${c.provider} ${c.model}`; } catch { /* Claude */ }
  let browser; try { browser = JSON.parse(readFileSync(join(dir, 'browser.json'), 'utf8')).browser; } catch { /* the first one */ }
  if (work) {
    let chosenFolder; try { chosenFolder = JSON.parse(readFileSync(join(dir, 'git-folder.json'), 'utf8')).folder; } catch { /* none */ }
    wrong ||= gitWorkWrong(work) || (chosenFolder?.endsWith(`work\\${ai.folder}`) ? '' : `folder ${chosenFolder}`);
  }
  const sort = o => JSON.stringify(Object.entries(o).sort());
  const ok = !wrong && JSON.stringify(saved.map(sort)) === JSON.stringify(wantSaved.map(sort)) && status === wantStatus && JSON.stringify(asked) === JSON.stringify(ai.asked ?? []) && (ai.llm ?? '') === chosen && ai.browser === browser;
  if (!ok) failed++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok && !process.argv.includes('-v') ? '' : `\n  saved ${JSON.stringify(saved)}\n  status ${status}\n  wrong ${wrong}\n  llm ${chosen} asked ${asked}\n${out}`));
  rmSync(dir, { recursive: true, force: true });
  server.closeAllConnections(); server.close();
}
// Each case has its own portal, entries and Edge, so four can run at once.
const only = process.argv.slice(2).find(a => a !== '-v');
const queue = [...cases, ...uiCases].filter(c => !only || (only[0] === '!' ? !c[0].includes(only.slice(1)) : c[0].includes(only)));
await Promise.all((only ? [1, 2, 3] : [1, 2, 3, 4]).map(async () => { while (queue.length) { const c = queue.shift(); await run(c, uiCases.includes(c)); } }));
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
