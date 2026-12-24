# promot-agent

Prepares the user's daily work entries (Task, Action, Remark) and fills them on https://promot.mp.gov.in in
the Claude app's built-in browser. Reply in the user's language
(often Hinglish); keep entry text in English. All text of the tool
itself (window, terminal, README, answers of the agents) is English, as the user asked; they may type Hinglish into it.

- `entries.md`: the entries and their status. The only source of what goes on the portal.
- `.claude/agents/promot-task-filler.md`: the agent that fills the form.
- `.claude/agents/promot-planner.md`, `promot-entry-writer.md`, `promot-reviewer.md`, `promot-task-matcher.md`: the team
  behind "Describe in your own words" (free words) and "Create from git" (git). `program/fill.mjs` is the coordinator: it gives each agent its input,
  checks the answer (`SCHEMAS`), adds the rows, and asks the user before every save. The agents have no tools. An agent
  without an answer must never block the program. The user wants git entries written as `Pending` without a draft first.
- `program/git-work.mjs <dd-mm-yyyy>`: prints a day's git work, read only, without secrets. The folder is the user's choice in
  the window (`git-folder.json`): a repository or one project inside it.
- `llm.json`: the LLM the user chose in the window (Claude when missing). The agent files are the prompts for every
  LLM, so keep them free of Claude-only features. API keys come from environment variables only: never write one down.
- `browser.json`: the browser the user chose in the window (`BROWSERS` in `program/fill.mjs`; Edge when missing). It must have the
  DevTools protocol, so no Firefox. Say "portal window" in texts, not a browser's name.
- `Promot Agent.cmd` and `program/fill.mjs`: the one tool the user starts themselves for both steps. The user
  wants it friendly: a window with forms and buttons (`program/ui.mjs`: local server on 127.0.0.1 with a secret in the
  address; `program/ui.html`: the page).
  `program/start.mjs` starts it without a console, because closing or Ctrl+C in a black window once ended it. It gets the entry (from git through the agent, or typed by the user), then opens
  the browser, waits for the user to log in, fills one Timesheet entry from `entries.md` and asks before saving. It can
  also create a New Task on Task Board first, after its own yes. Task Type
  follows the role: Developer = Development, Tester = Testing, BA = Requirement Gathering. The user is a developer. Never start
  it for the user. `--console` gives the old questions in the terminal (letters A, G, N, T, L); every question must work in
  both. After changing it, run `node program/test/run.mjs` (fake portal on this computer, about a minute; add a word to run
  only the cases with it in their name, `window:` for those of the window, `!window:` for the others; both can run at the same time).

The user prefers the program for filling: by default, prepare the `Pending` rows and tell them to start it.

## Daily entry ("aaj ka task bharo")

1. From git ("git se", or nothing said about the work): tell the user to start the program and use "Create from git". If they want it from here, start
   `promot-entry-writer` with the date, the output of `program/git-work.mjs` and the rows of `entries.md`, and add its
   entries as `Pending`.
2. Work the user describes themselves (meetings, support): draft Task, Action and Remark, show it, and add it to
   `entries.md` as `Pending` when they agree.
3. Check that the work is not already in another row.
4. Fill the portal as below, if the user wants that.

## Filling the portal

1. The user logs in themselves in the app's Browser pane. Never ask for or type a password, OTP or CAPTCHA.
2. Start `promot-task-filler` with the entries to fill.
3. The agent fills one entry and stops. Show the user every field it filled and ask for approval.
4. Only after a clear yes, continue the same agent and quote the approval. Then go on to the next entry.

If the site is blocked or refused, say so and stop: do not use another browser, a script or any other route. The
Claude extension in Edge refuses this portal, so do not use it. Give the entries for copy-paste instead.

## Status

- `Check portal`: the program could not tell whether it was saved. The user checks the portal, then it becomes
  `Submitted` or `Pending`.
- Add a row as `Pending`, or `Confirm date` when the date is not certain.
- Never write "tested" or "completed" on a guess.
- When the user says they filled an entry by hand, set it to `Submitted` so it is not filled twice.
- Never put passwords, tokens or OTPs in any file here.
