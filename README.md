# Promot Agent

Fills your daily work entries (Task, Action, Remark) on promot.mp.gov.in. Everything is in one window with buttons and forms.

## Daily use: `Promot Agent.cmd`

1. Double-click `Promot Agent.cmd`. The "Promot Agent" window opens.
   A small black window shows for a moment and closes by itself.
2. Choose or create an entry:
   - **To fill**: click "Fill on portal" next to an entry that is ready. Use "Edit" first if the text is wrong, or to delete it.
   - **Describe in your own words**: English, Hindi or Hinglish, for example "kal ka git wala kaam bharo, 8 ghante office se".
   - **Create from git**: choose the project folder and the date. The agent reads that day's work and writes the entry.
   - **Fill in the form yourself**: for work that is not in git, such as meetings or support. You choose the task first, then
     write Action, Remark and hours with that task and its last entry in view.
   - **Create a new task**: only a new task on the Task Board.
3. A browser window opens with the portal. Log in there yourself. Type your password only on the portal page.
4. Choose the task (or "Create a new task"), then enter hours, Work From and Status.
5. Check the filled entry and click "Yes, save". Nothing is saved before that.

To stop halfway, click "Back to start" at the top. Nothing is saved without your yes.
You log in once for as long as the tool is open. Closing the tool's window ends everything.

## The agents

The program passes the answer of each agent to the next:

1. Planner: understands your words (work, date, hours, Office/Home, status). The program asks for what is missing.
2. Writer: writes Task, Action and Remark from git.
3. Reviewer: compares the entry with git or your words, corrects mistakes and points out duplicates.
4. Matcher: suggests the right task from the portal's list, or a new one.

The agents never save anything; the yes is always yours. "Fill in the form yourself" and "Create a new task" do not use
them, unless you already used them since opening the tool.

## Choosing the browser

Click "Browser" at the top of the window. The tool shows those installed on this computer: Microsoft Edge, Google Chrome,
Brave or Vivaldi. Firefox cannot be used. The choice is kept in `browser.json`. If you change it while the portal is open, that
window closes and you log in again. Promot Agent's own window uses the new browser from the next start.

## Choosing the LLM

Click "LLM" at the top of the window. The choice is kept in `llm.json`.

| LLM | What it needs | Where your data goes |
|---|---|---|
| Claude (default) | Login of the Claude CLI | Anthropic |
| OpenAI (GPT) | `OPENAI_API_KEY` | OpenAI |
| Google Gemini | `GEMINI_API_KEY` | Google |
| Ollama | Ollama and a model on this computer | Nowhere, it stays on this computer |
| Other (OpenAI-compatible API) | Address, and `LLM_API_KEY` | That address |

- Your data here means your words, that day's git changes, `entries.md` and the names of your portal tasks.
- Put an API key in Windows under "Edit environment variables for your account". Never type it in the tool or in a file.
- The program tests an LLM with one Hinglish sentence before using it. Small local models are slow and make more mistakes:
  on this laptop (no GPU) llama3.1 understood a normal sentence in 1 to 2 minutes, but an entry from git was not finished
  after 9 minutes.
- Claude needs its own login, separate from the portal. If it is missing, the program opens the login page.

## Good to know

- New task: you choose the project (only if you have more than one), then sprint and module, then the activity, and then write
  the task. Task Type follows your role (Developer = Development, Tester = Testing, BA = Requirement Gathering) and is optional:
  choose "Leave empty" to skip it. Project, Module,
  Activity and Priority come from the portal's lists.
- Sprint: above the list of tasks you switch between "Current sprint" and "Previous sprint". When you create a new task you
  switch the sprint on the Module screen. Only the one sprint before the current one is offered.
- Plan Start and End Date are filled in with the dates of the chosen sprint. You can change them, but they must stay inside the
  sprint (Sprint 81: 14 to 25 December 2026). The portal refuses others.
- If the work belongs to an existing task, choose that one instead of creating a new task.
- If git has no new work, the agent writes nothing.
- The portal's browser window always starts with an empty profile, so you log in each time you open the tool and no password is kept.
- If the portal's form changes, the program stops and saves nothing.
- If the window does not open, the black window stays and says why. The log is `%TEMP%\promot-agent.log`.
  The old way in the terminal: `node program/fill.mjs --console`.

## Status of an entry

- `Pending`: still to be filled
- `Confirm date`: the right date is needed first
- `Submitted`: on the portal, will not be filled again
- `Check portal`: not sure whether it was saved. Look on the portal, then set it to `Submitted` or `Pending`
- `Duplicate`: the same work is already in another entry

## Filling from the Claude app instead

1. In the Claude desktop app, `promot.mp.gov.in` must be in Settings > Code > Allowed sites. (The Claude extension in Edge
   does not open this portal.)
2. Open a session for `D:\promot-agent` in the Code tab and log in to the portal yourself in the Browser pane. Never type
   the password or OTP in the chat.
3. Write what you did, or ask for the entry from git. Check the draft, then the filled form. It is submitted only after your yes.

## On another computer

- Needs Windows, Node.js 22 or newer, and Edge, Chrome, Brave or Vivaldi. No packages to install.
- `entries.md`, `llm.json`, `browser.json` and `git-folder.json` stay on your computer and are not in git. The tool creates them.
- "Create from git" reads one folder: "Change folder" lists the projects of the repository, or you browse to another one. A
  whole repository or one project inside it is possible; with one project, only its changes count. The tool only reads.
- Tests: `node program/test/run.mjs` (they use a fake portal on this computer).
