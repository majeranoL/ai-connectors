# ai-connectors

**A team of AI agents that plan, build and review your code together, while you watch them work in a 3D office.**

ai-connectors turns [Claude Code](https://code.claude.com/docs), [Codex](https://developers.openai.com/codex) and the API AIs you bring (DeepSeek, Kimi, Xiaomi MiMo, OpenRouter, Ollama) into one team. You give it a task; one member plans, another reviews the plan, a developer builds it on its own branch, a reviewer checks the code, and the builder fixes what the reviewer found. Every step writes a short shared record, the **baton**, so nobody starts cold, and everything the team learns goes into a shared **brain**: a folder of Markdown notes you can open in [Obsidian](https://obsidian.md).

Nothing lands in your project until you press **Keep the changes**, and nothing goes to GitHub until you tick or press **Push**.

![The AI Office: the team at their desks with the brain in the middle](docs/office.png)

**Contents:** [Get started](#get-started-in-the-app) · [How it works](#how-it-works) · [The desktop app](#the-desktop-app) · [Chat](#one-ai-chat) · [Your team](#your-team-who-plans-codes-reviews-and-answers) · [Bring your own AI](#bring-your-own-ai-deepseek-kimi-mimo-and-more) · [The brain](#the-brain-obsidian) · [Saving tokens](#saving-tokens) · [The AI Office](#the-ai-office) · [Command line](#from-the-command-line) · [Recipe reference](#the-recipe-ai-connectorsyaml)

## Get started in the app

No terminal needed.

1. **Install it.** Download `ai-connectors-Setup-<version>.exe` (Windows), the `.dmg` (macOS) or the `.AppImage` (Linux) from the [releases page](https://github.com/majeranoL/ai-connectors/releases). The installers aren't code-signed yet: on Windows, SmartScreen says it "protected your PC", so press **More info**, then **Run anyway**. If Edge says the file "isn't commonly downloaded", open its downloads list, press **…** next to the file, then **Keep** and **Keep anyway**. Each release lists SHA-256 checksums in `SHA256SUMS.txt`.
2. **Let it check your computer.** The first screen looks for Claude Code, Codex and Git, and shows the install and sign-in commands for anything missing, with a Copy button. You need Claude Code or Codex (or both) to make changes; DeepSeek, Kimi and MiMo run through Claude Code with your API key.
3. **Add your project folder** and press **Set up**. A short guide asks which AI does the work, takes a provider's key right there (kept on this computer, encrypted), shows who the Software office needs (a project manager first, a developer and QA if you want them) with an **Add** button for each, and suggests a first task.
4. **Ask for a change in the chat.** It becomes a ticket with a card in the chat; a big change shows its plan there first and waits for **Go ahead**. Watch the team in the office, then look over the diff on the card and press **Keep the changes** (or **Throw it away**). Tick **Push** beside it to send them to GitHub too.

When a newer version is out, a note at the top of the app links to it (it asks GitHub's public releases page at most once a day, with nothing about you or your projects; set `AI_CONNECTORS_NO_UPDATE_CHECK=1` to turn it off). If something goes wrong, **Copy a problem report** under Settings copies your versions and the newest errors, ready to paste into an [issue](https://github.com/majeranoL/ai-connectors/issues).

## How it works

```
 you ──task──▶ planner plans ──baton──▶ a reviewer checks the plan
                                            │ blocking findings? back to the planner (capped)
                                            ▼
          a reviewer checks the code ◀──baton── developer builds (on its own branch)
                    │ blocking findings? back to the developer (capped)
                    ▼
                  done: changes waiting for you to keep or throw away
```

- **A baton, not a chat log.** Each step ends with a structured summary (checked against a schema). The next agent gets it first, in its prompt and as `baton.md` / `baton.json` on disk.
- **Review in both directions, plans included,** with any mix of members you set.
- **A budget on every loop.** Findings are `blocking` or `minor`. The loop stops when no blocking findings are left, or at `maxRounds` (default 2), so a review loop can't quietly use up your plan.
- **Swap on limits.** When one agent reports a usage limit, another picks up the baton. If all are out, the run pauses and says when the first limit resets; the app picks it back up by itself then, unless its ticket was closed or has a newer run. The next ticket in that line waits with it.
- **Ride out hiccups.** A dropped connection, a busy server or a CLI that falls over gets two more tries before the run pauses, and nothing is lost. Closing the app mid-run ends the agents' programs and pauses the task, ready to pick up next time.
- **Its own branch.** The building agent works on an `ai-connectors/<run>` branch in a separate git worktree, never in your checkout, and a safety check looks for keys, password files and huge files before anything is kept.
- **One set of instructions.** `AGENTS.md` is the source and `CLAUDE.md` imports it, so the agents stop drifting apart.

Tools like Orca and Emdash run many agents side by side. Making different agents work on **one** task together is still done by hand: you copy the plan from one window to the other, paste review comments back and re-explain decisions every time. ai-connectors does that relay for you.

## Requirements

- The official [Claude Code](https://code.claude.com/docs) CLI (`claude`), the [Codex](https://developers.openai.com/codex) CLI (`codex`), or both. The app can install them and start their own sign-in: press **Install** or **Connect** on the start page or in Settings, under Your AIs. With only one, see [Using only Claude](#using-only-claude).
- git (optional, but needed for the separate worktree and for Keep and Push)
- For the command line or a build from source: Node.js 20 or newer. The installers bring their own.

Windows is the main platform, and every change is tested on Windows as well as Linux. Claude Code and Codex installed with npm work as they are: ai-connectors reads npm's `claude.cmd` and `codex.cmd` wrappers and runs the program behind them directly, so no shell ever sees your prompt. Native installs (`claude.exe`) work too. If yours lives somewhere unusual, set `AI_CONNECTORS_CLAUDE_BIN` or `AI_CONNECTORS_CODEX_BIN` to the program's path. Prompts go to the agents on standard input, so long ones fit Windows' command-line limit.

ai-connectors only starts the official CLIs on your machine. It never reads, stores or forwards your login tokens. Check each provider's current terms for how you may use your subscription or API key with automation.

## From the command line

Everything in the app works from the command line too, and both use the same `ai-connectors.yaml` and brain.

```sh
# not on npm yet: install from source (once it's published, npm install -g ai-connectors)
git clone https://github.com/majeranoL/ai-connectors.git && cd ai-connectors && npm install && npm run build && npm link

cd your-project
ai-connectors init          # ai-connectors.yaml, AGENTS.md + CLAUDE.md, and the brain (five empty offices, no agents yet)
ai-connectors team jobs     # the jobs a new agent can take: project manager, front-end developer, ...
ai-connectors team add "Sage" --as pm --cli claude
ai-connectors team add "Echo" --as fullstack --cli codex
ai-connectors team add "Hawk" --as reviewer --cli claude
ai-connectors doctor        # checks claude, codex, git and the recipe
ai-connectors doctor --live # tries a real step with each agent (uses a little of each plan)
ai-connectors run "Add rate limiting to the login endpoint" --office
```

`--office` prints a local address (http://127.0.0.1:4317). Open it to watch the run.

## One AI: chat

Rather than pick an agent and a command, just talk to it. Claude and Codex answer as one assistant, called ai-connectors, with one conversation and one memory:

```sh
ai-connectors chat "How does the login endpoint check passwords?"
ai-connectors chat "Add a 5-per-minute rate limit to it"
ai-connectors chat          # no message: keep chatting until you type exit
```

Each message is routed for you:

- **Questions** go to Claude (by default), which reads the repo and answers without editing anything.
- **Changes** go to Codex (by default), which edits your checkout, and then Claude checks the work once. In the desktop app every change becomes a [ticket](#tickets-from-the-chat) and goes on its own branch for you to keep or throw away. On the command line it goes straight into your checkout, or with `approvePlan: true` waits for your yes to a short plan first.
- **Big tasks** (a long message, a list of steps, or words like "migrate", "redesign" or "from scratch") run the full recipe: plan, build and review.
- **Usage limits:** when one agent is near its limit, the other one takes the message, so you keep going. If the reviewer is near its limit, the change goes through without a review.
- **With a team** (see [Your team](#your-team-who-plans-codes-reviews-and-answers)), the roles decide instead: questions go to a member who answers, changes to a member who codes, and a member who reviews checks them, on the other CLI when there is one. Big tasks go to the whole team.

You can steer it: start a message with `@claude`, `@codex` or a team member's name (`@Astra`, `@Opus planner`) to pick who answers, or with `/ask`, `/do` or `/plan` to pick the kind of work. The project manager takes every ticket, and hears whom you named. Say "go on" to pick up a message that stopped on a limit or that you stopped.

- **Watch and stop.** Each step shows as it happens: in the terminal as a line, in the app as a list under the message. Ctrl+C in the terminal, or Stop in the app, ends the agents' programs and pauses the work where it was. Say "go on" to carry on.
- **Remember things from the chat.** "remember that the staging server is slow on Mondays" saves a lesson to the shared memory straight away, without asking an agent. "make it a rule that every PR has a test" (or `/rule ...`) saves a rule. A question like "remember that bug we fixed?" is still a question. If the new line seems to disagree with a note already there, the reply says which one. "forget that" (or `/forget`) takes back the newest change to the memory.

Every answer carries a small tag with who wrote it and who checked it. Both agents see the recent conversation and the shared memory, so a switch from one to the other keeps the context. Conversations are saved in `.ai-connectors/chat/`, and a readable copy goes in the brain under `Conversations/`. `--new` starts a fresh conversation, and `--conversation <id>` goes back to an older one.

The idea is close to a gateway like [OmniRoute](https://github.com/diegosouzapw/OmniRoute), which routes requests across providers and falls back on quota. The difference is the level it works at: ai-connectors routes whole tasks between the two coding agents, each signed in with its own CLI, and shares the repo, the conversation and the memory between them. It isn't an API proxy.

## The desktop app

Rather not use a terminal? The app does the same things from a window:

- **Projects:** add a project folder from the sidebar, and set it up with one button. In the browser, **Add a project folder** opens a finder: search your folders by name (it looks under your home folder, Desktop and Documents included), or browse from Home, Desktop, Documents or a drive. Folders with a Git repository are marked, and you can still paste a full path. With no project yet, a Start here screen walks through the three steps: Claude Code and Codex found, a project folder picked, and a first message. Once a project is set up with no agents yet, a short guide above the chat asks which AI does the work (Claude Code and Codex, one of them, or DeepSeek, Kimi or Xiaomi MiMo), takes the key right there for a provider, sets up a suggested team in one press (a project manager, a developer and a reviewer, or the whole office on that provider), and then suggests a first task. Messages in the app name its buttons, not terminal commands. The project's folder is always shown under its name, the app warns if the folder is ai-connectors' own code, and Settings can remove a project from the list without touching its files.
- **Ask, look, keep:** the main flow once a project is open. Ask for a change in the chat and it becomes a [ticket](#tickets-from-the-chat). A big change shows its plan first, with **Go ahead** and **Change the plan** (or just reply "yes", or say what to change). All of it happens on the ticket's card in the chat. The team works on its own branch. When it's done, the ticket lists the files it changed, shows the diff, and offers **Keep the changes**, which merges the branch into the branch your project is on, or **Throw them away**. If your own uncommitted work or a clash would get in the way, nothing is merged and the card says why. When the changes clash with what's on your branch now (say another office's work was kept first), the card says so before you press Keep and offers **Bring them up to date**: your branch is merged into the run's own branch, and where both changed the same lines, the member who built the changes sorts the conflicts out. Your checkout isn't touched, and if any conflict is left, nothing changes. Before anything is merged, a safety check looks at the changes: a file that looks like it holds a password or a key (`.env`, `*.pem`, a credentials file), a new line that looks like an API key or a private key, a file over 5 MB, or installed packages like `node_modules`. Any it finds are listed on the card, and keeping them takes a second yes; a ticket with any of them never ships on its own, it waits for your approval. The shared memory's own files (`AGENTS.md`, `CLAUDE.md`, anything under `.ai-connectors/`, and your Obsidian vault if it sits inside the project) don't count as your work, so committing the memory never blocks Keep; they stay as the run left them, for you to commit when you like. Keeping makes a commit under your own git name, with no AI attribution lines; if an agent or member has **Handles git** ticked, it writes the commit message from the diff, in the style of your recent commits. Beside Keep are two boxes, **Push** and **Deploy**, and both start unticked every time: Keep alone only merges on your computer. **Push to GitHub** above the chat pushes later: it shows the remote, the branch and every commit that would go, and pushes only when you press Push. It never forces: if GitHub has commits you don't, it says to pull first. Every plan, approval, keep, throw-away and push is written to `Decisions.md` in the shared memory, beside the agents' own decisions and lessons. The Memory page shows the memory's folder with **Use my Obsidian vault** (the same folder finder) and **Open in Obsidian**. 

While a ticket works, its card in the chat, the Tickets page and the desk in the office show one live line, like "Editing login.tsx", "Running the tests" or "QA: reading the changes". Press it for the last 10 steps with their times. It is read from what Claude Code and Codex print anyway, so it uses no tokens. It shows file names and the kind of command, never the command itself, its output or what is in a file, and it is kept only in memory while the ticket works. An AI that prints nothing until it is done shows only that it is working.

**Tell it now** sits beside **Send** while the conversation's ticket works. **Send** waits until the work so far is done. **Tell it now** interrupts: the edit or command going on gets up to 10 seconds to end, the session stops, and the same session goes on with your words, told to check its last edit first. What it changed stays on the ticket's branch.

- While it plans, your words change the plan. While the tests or QA run, those stop, the builder hears you, and they run again.
- With workers, every one that was busy stops, and the project manager decides what to hand out again.
- It never approves a plan, keeps, pushes or deploys, whatever you type, and it never goes past the usage pause: there your words wait for **Go on**.
- If the session can't be picked up again, a new one starts from the work on the branch, and the ticket says so.
- It works the same with Codex as the main agent. Codex doesn't say which worker does a step, so there the live line speaks of "a helper", and its tokens show once the work ends.
- It costs about one more message in the same session, and more when tests lead to fixes or QA has to check again. All of it counts toward the ticket's limits.

A ticket waits on you in its own card in the chat. Work with no ticket (started on the command line, or before changes became tickets) and a push or a deploy you open show in one bar just above where you type. One card is open at a time; the others fold to a single line you can click open. **Ctrl+Enter** approves the plan you're reading (or sends the changes you typed to it) and keeps the changes, while you're in that card (click it first). The **Push** box names the remote, the branch and the commits already waiting to go with it, and the **Deploy** box names the command. If the branch moved between your look and your press with a box ticked, nothing is kept, pushed or deployed; if it moved during the keep, the changes are kept and the push waits for you.

When something waits on you, the project in the list on the left says so ("Needs you: approve the plan"), the window's title counts how many projects are waiting, and if you're in another window the app shows a desktop notice and flashes its taskbar button. The list of projects is a thin strip, two letters for each project, so the chat and the office have more room: the arrow on top opens it, and it stays the way you leave it. Pushes you haven't made yet don't count as waiting.

Tick "Show me the plan of every change first" in Settings to see the plan of small changes too. On the command line, `approvePlan: true` in the recipe does the same: `ai-connectors resume <run>` approves, and `--change "..."` sends the plan back.
- **Office:** chat with Claude and Codex as one assistant, in a panel you can hide, beside the 3D office where you can watch who is working. **Details** opens the desks, usage and history. Pick who does it (or which team member) and what kind of work it is, or leave both on auto. Each step shows under your message while it works, and Stop pauses it. Older conversations are in the picker, and Resume picks up a message that stopped. With more than one office, a menu beside "who handles it" picks the office a message goes to, and only that office's people are offered. While offices work at the same time, each step that may change files is told what the other offices are working on and which files they've changed so far, so they stay out of each other's way.
- **Agents and models:** each side's model, its extra agents (0 to 2) and their models, whether the CLI may use its own subagents, what it does in your own words, and the skills it uses (see Skills below). With a team on, these are set per member on the Team page instead.
- **Memory:** read and edit the notes both agents share, add a rule or a lesson in one line, search the memory, decisions, runs and conversations, see notes that may disagree, and see who changed what, with an Undo button on each change.
- **Settings:** your keys for DeepSeek, Kimi, MiMo and other providers (kept on this computer, never in the project, and encrypted with the system's own key store in the app; see [Bring your own AI](#bring-your-own-ai-deepseek-kimi-mimo-and-more)), and the test command. The Obsidian vault is on the **Memory** page. What Pro and Max set, and other fine tuning, is in `ai-connectors.yaml`.
- **Team:** who works for you, and on which AI. A new project starts with five empty offices and nobody in them: press **Add a worker** and pick a job (the app suggests the one your team needs next, like a project manager first, then a developer, then a reviewer). The job fills in what the worker does, its skills and how it works, plus a name you can change. Workers sit under their office's name, with **Main agent** on the one that runs it. Press one to change its name, job, AI or model, or to remove it; **More** has the effort, what it does, its office, instructions, skills and who writes commit messages. **Start over with a ready-made team** has one worker for Claude Pro, the software team, **Run the whole office on DeepSeek** (or Kimi, or MiMo) and **Turn the team off**. The main planner, backups, how many work at once and who merges plans are set in `ai-connectors.yaml`; the page keeps what is there. **+ Worker** in the office asks which office the new worker joins. The menus offer only the AIs you have connected: signed in, or with a saved key. With one, there is no AI menu. **Connect another AI** opens Settings, and a worker whose AI is no longer connected stays and says so.
- **Checks:** whether `claude`, `codex` and git are ready, and a button that tries a real step with each agent. Below them, **Copy a problem report** copies your versions and the newest errors from the app's log (`~/.ai-connectors/logs/app.log`, with keys blanked out), ready to paste into an issue.
- **First run:** on first launch, or from the sidebar, a screen shows whether Claude Code, Codex and Git are on this computer, with the install commands for any that are missing (copy them with one click) and the sign-in step for each. Check again picks up a tool installed while the app is open, without restarting it.

Everything it saves goes to the same `ai-connectors.yaml` and brain, so the commands keep working alongside it.

```sh
npm run app              # from a clone: builds, then opens the app window (Electron)
ai-connectors app        # or open the same screens in your browser
```

`ai-connectors app` prints a link with a one-time key; open it once and the browser keeps the key as a cookie. The app only listens on 127.0.0.1, and only the window that opened that link can use it. The app still starts the real `claude` and `codex` CLIs, so they need to be installed and signed in as above.

**Installers:** every release on GitHub has a Windows installer (`.exe`, which lets you pick the install folder and adds Start menu and desktop shortcuts), a macOS `.dmg` and a Linux `.AppImage`. `npm run dist:app` builds the one for your own system into `release/`, and the Release workflow builds all three when started from the Actions tab. They are not code-signed, so macOS and Windows warn the first time you open them (on Windows: **More info**, then **Run anyway**).

## Commands

| Command | What it does |
| --- | --- |
| `ai-connectors init [--vault <path>] [--classic]` | Writes `ai-connectors.yaml` with five offices and no agents yet, sets up `AGENTS.md`/`CLAUDE.md`, creates the brain. `--vault` points the brain at an existing Obsidian vault; `--classic` starts with Claude and Codex sharing the work instead. |
| `ai-connectors chat ["<message>"]` | Talks to Claude and Codex as one assistant (see One AI: chat). With no message it keeps chatting. `--new` starts a new conversation, `--conversation <id>` continues an older one. |
| `ai-connectors ask "<task>"` | A quick task: one agent does it and the other reviews it once, with no plan step. `--by claude` picks who does it, `--no-review` skips the review, `--here` works in your checkout instead of a separate branch. Same as `run --quick`. |
| `ai-connectors memory [show\|add\|search\|history\|undo\|sync]` | Shows the memory both agents share, saves a line to it (`add "Use pnpm" --rule`, or a lesson with `--from claude`), searches it with runs and conversations (`search "auth tests"`), lists who changed what (`history`), takes one change back (`undo 12`), or copies it into `AGENTS.md`/`CLAUDE.md` again. |
| `ai-connectors team` | Shows or changes your team: who plans, codes, reviews and answers, on which CLI and model, with each member's skills and what it does. See below. |
| `ai-connectors qa [on\|off\|test\|app\|deploy\|run]` | What QA checks by itself after each build. Shows the test command (set or found), sets it (`test "npm test"`), turns on the app check (`app "npm run dev" http://localhost:3000`), sets the deploy command (`deploy "npm run deploy"`), or runs the checks now on your folder (`run`, no tokens used). See Tests, QA and deploy. |
| `ai-connectors deploy [--yes]` | Runs your deploy command in your project folder: shows the command, branch and commit first and asks, unless you pass `--yes`. Never runs on its own. |
| `ai-connectors push [--yes]` | Pushes your branch to the remote it tracks (usually GitHub): lists the commits that would go and asks first, unless you pass `--yes`. Never forces. |
| `ai-connectors skills` | Lists the skills on this computer that agents and team members can be given, and where each one comes from. |
| `ai-connectors run "<task>"` | Runs the recipe. `--max-rounds <n>` caps review rounds, `--no-swap` pauses instead of swapping on limits, `--office` opens the office view. `--claude-model`/`--codex-model` and the helper flags pick models and helpers for this run. `--lean` saves tokens for this run, `--budget 300k` stops it before it passes 300,000 tokens, and `--full` runs the whole plan even when token saving would make it a quick ask. |
| `ai-connectors saving [on\|off\|budget <tokens>]` | Token saving for small plans like Claude Pro, and a token budget per run. With no action it shows what it does and what a full run and a quick ask will likely use. See Saving tokens. |
| `ai-connectors agents [list\|add\|remove\|model\|git\|only]` | Lists each desk and its model, adds or removes a helper (`add claude --model haiku`), sets a desk's model (`model "codex 2" luna`), picks who writes commit messages (`git claude`, or `none`), or uses one AI only (`only claude`, `only codex`, or `only both`). |
| `ai-connectors status [run]` | Lists runs, or shows one: phase, round, steps, usage per member (a share of the plan, or cost for members on a paid API key), open findings, branch. |
| `ai-connectors resume [run]` | Continues a paused, failed or stopped run. `--extra-rounds <n>` gives a stopped run more review rounds; `--pick <n>` chooses one of the plans a team wrote; `--budget <tokens>` (or `none`) gives a run that stopped on its budget a new one. |
| `ai-connectors usage` | Shows how much of Claude's and Codex's plan limits are used, as a percentage, with when each window resets. |
| `ai-connectors app [--port <n>]` | Opens the app's screens in your browser (port 4318 by default). |
| `ai-connectors office [--port <n>]` | Opens the AI Office for this repo. It only reads run files, so it can watch a run started in another terminal. |
| `ai-connectors doctor [--live]` | Checks both CLIs, git and the recipe, and lists each desk's model. `--live` also sends each agent two tiny prompts in an empty folder, one of them resuming the session, to prove a real step works. It uses a little of each plan. The app's Checks tab has the same thing as Try the real agents. |

Ctrl+C during `run`, `ask`, `chat` or `resume` ends the agents' programs and pauses the run where it was, so `resume` (or "go on" in the chat) picks it up. A second Ctrl+C quits at once.

## The recipe: `ai-connectors.yaml`

```yaml
version: 1
phases:
  - name: plan
    kind: plan          # the author only reads the repo and writes a plan
    author: claude
    reviewer: codex     # leave out (or null) to skip review
    maxRounds: 2
  - name: build
    kind: build         # the author edits files, in its own worktree
    author: codex
    reviewer: claude
    maxRounds: 2
    worktree: true
swapOnLimit: true
approvePlan: false      # true: stop after every plan until you approve it; the desktop app always asks for a big change
test: npm test          # the author is asked to run it; Claude may run it without asking
agents:
  claude: { model: null, extraArgs: [], timeoutMinutes: 30, budgetTokens: null, budgetUsd: null, helpers: 0, helperModels: [], subagents: null }
  codex: { model: null, extraArgs: [], timeoutMinutes: 30, budgetTokens: null, budgetUsd: null, helpers: 0, helperModels: [], subagents: null }
usage:
  warnAt: 80            # warn when an agent passes this % of its limit or budget
  swapAt: 95            # hand the next step to the other agent past this %; null turns it off
  pauseTicketAt: 5      # a ticket asks you after it moved your 5-hour Claude limit this much; null turns it off. Left out: 5 on Pro, else off
brain:
  vault: null           # e.g. ~/Documents/Obsidian/Work. Default: .ai-connectors/brain
  folder: AI Office
  memoryBudget: 12000   # characters of memory notes put in each prompt
  agentFiles: true      # keep a copy of the memory in AGENTS.md and CLAUDE.md
  learn: true           # save what the agents learn while they work here
chat:
  answer: claude        # who answers questions: claude, codex, or auto (whoever has more usage left)
  change: codex         # who makes changes: claude, codex, or auto
  review: true          # the other agent checks each change once
  here: true            # changes go into your checkout; false uses a separate branch (only the main office; other development offices always use a branch)
  bigTasks: plan        # plan: big tasks run the phases above; change: treat them as a normal change
  history: 12           # how many recent messages both agents see
  replies: short        # how answers read: short (plain words) or caveman; both keep warnings, errors and asked-for explanations whole
```

Swap the agents around, drop a review, or add phases (for example a second `plan` phase for a design review).

## What each agent may do

| Step | Claude Code | Codex |
| --- | --- | --- |
| Plan, any review | Read, Grep, Glob and read-only `git` commands. Edit and Write are blocked. | `--sandbox read-only` |
| Build, fix | Edits accepted automatically, plus the test command (yours, or the one QA found). Nothing else in the shell. | `--sandbox workspace-write` |

Each agent keeps its own session across the run (`--resume` for Claude, `codex exec resume` for Codex), so it remembers its own earlier steps. The baton is how it learns what the other one did.

## Choosing models

Every desk can run its own model. `model` is the lead's; `helperModels` lists the helpers' in order, and a helper without one uses its lead's. `null` leaves the choice to the CLI.

```yaml
agents:
  claude: { model: opus, helpers: 1, helperModels: [haiku] }
  codex: { model: sol, helpers: 1, helperModels: [luna] }
```

Or from the terminal, which writes the recipe for you:

```bash
ai-connectors agents                            # list each desk and its model
ai-connectors agents add claude --model haiku   # a new Claude helper on Haiku
ai-connectors agents add codex --model luna     # a new Codex helper on Luna
ai-connectors agents model "claude 2" sonnet    # change one desk's model
ai-connectors agents remove codex               # drop the last Codex helper
```

For one run only: `run --claude-model haiku --codex-model luna`, plus `--claude-helpers`, `--codex-helpers`, `--claude-helper-model` and `--codex-helper-model`.

| Side | Names you can use | Passed to |
| --- | --- | --- |
| Claude Code | `opus`, `sonnet`, `haiku`, `fable`, `opusplan`, `default`, or a full name like `claude-opus-5-5` | `claude --model` |
| Codex | `astra`, `sol`, `terra`, `luna`, which become `gpt-6.3-astra`, `gpt-6.2-sol`, `gpt-6.1-terra` and `gpt-6-luna`, or any full model id | `codex exec --model` |

**Effort.** Add the effort after a colon: `opus:high`, `claude-opus-5-5:xhigh`, `luna:max`, or `:low` for the CLI's default model at low effort. The levels are `low`, `medium`, `high`, `xhigh` and `max`. Claude Code gets `--effort <level>`; Codex gets `-c model_reasoning_effort=<level>`. A model that can't run a level uses the nearest one it can, as each CLI decides.

In the app, each model is three menus: the family (Haiku, Sonnet, Opus or Fable for Claude; Astra, Sol, Terra or Luna for Codex), the version (like Opus 5.5, or "Latest", which follows new releases by itself), and the effort. **Other…** takes any model name the CLI accepts.

- A model on the wrong side, like `haiku` for Codex or `luna` for Claude, is refused before anything runs.
- Any other name is passed through as written, with a note, because both CLIs add models over time. Claude Code says on the first step if it doesn't know a name; Codex does the same.
- The short Codex names follow Codex's model list as of December 2026. Some models only show for some accounts, and Codex is retiring older ones, so check `codex` itself if a name stops working.
- The usage percentage is whatever the CLI reports for your account. Neither CLI reports a separate number per model, so a cheaper model shows up only as the shared percentage rising more slowly.

## Your team: who plans, codes, reviews and answers

A new project opens with five offices and nobody in them:

| Office | What it does | How it works |
| --- | --- | --- |
| **Software** | Plans, builds and checks your code | Tickets on their own branch |
| **Design** | Screen ideas, wording and style guides | Files in its own folder |
| **Marketing and social media** | Posts, campaigns and content plans | Files in its own folder |
| **Research** | Finds, compares and sums up, with web search | Files in its own folder |
| **Customer support** | Replies, help pages and FAQs | Files in its own folder |

A new project shows a hiring list in the chat and on the Software room: pick which AI does the work, then add a project manager, which is all it needs. Developer and QA are optional, and a designer, DevOps and more developers are offered after. The list says **Needs a project manager**, then **Ready for tickets**. Ask for a change before that and your message stays in the box while the form for the missing job opens; no AI starts. **Or use the ready-made team** hires for you in one press.

Software is the main office: it comes first, and the chat goes there unless you pick another. You can rename any office, remove any but Software, and have up to 8. The other four each have a job of their own (visual designer, social media marketer, researcher and support writer), and one worker is enough there. Their folder isn't part of your git project, and they can't post, email or use design apps. Research can search the web; it reads what a search returns and opens only the documentation sites Claude Code trusts by itself. Each search uses more tokens, so the office's box in the picture's designer has a switch for it, **Can search the web**, which works for the other three too. In a project you made before this, turn it on there. An empty office uses no tokens: a message to it opens the form for the worker it needs, and what you typed stays. On a Pro plan the first worker in a second office shows the token warning first. A project you already have doesn't change; **Add the five offices** on its Team page adds the ones it lacks.

There are no AI agents at the start, only the shared brain (`team: { members: [] }` in `ai-connectors.yaml`). You add each agent yourself, give it its own name, and pick a job for it; sending a task before there's anyone to do it says how to add one instead of failing, while "remember that ..." works from the start. `ai-connectors init --classic` keeps the older start, where Claude and Codex share the work with no team.

**Jobs for a new worker.** `ai-connectors team jobs` (or **Add a worker** on the Team page) lists ready-made jobs: project manager, front-end, back-end, full-stack and mobile developer, UI/UX designer, software architect, code reviewer, QA engineer, security reviewer, DevOps engineer, data engineer, technical writer and helper, and the four jobs of the other offices. Each fills in the roles it plays, a description of how it works, the skills that suit it (ticked when they're on this computer) and a name like Pixel or Atlas; change any of it before you save. `ai-connectors team add "Pixel" --as frontend --cli claude` does the same from the terminal, and `--cli` takes any agent the project adds, like `ds-pro`. A team can be saved while it's still missing someone; a run says which step has nobody (for example "Nobody in the team plans yet, so the plan step can't run").

Instead of one Claude and one Codex, you can set up a team: each member has a name, the CLI that runs it, a model, and one or more roles. For example, one Opus that codes, another Opus that plans, and Astra on Codex planning at the same time:

```bash
ai-connectors team set "Opus coder:claude:opus:code" "Opus planner:claude:opus:plan,review" "Astra:codex:astra:plan,review"
```

That writes this to `ai-connectors.yaml`:

```yaml
team:
  members:
    - { name: Opus coder, cli: claude, model: opus, roles: [code] }
    - { name: Opus planner, cli: claude, model: opus, roles: [plan, review] }
    - { name: Astra, cli: codex, model: astra, roles: [plan, review] }
  leadPlanner: Opus planner   # null: the first planner
  mergePlans: auto            # or pick
  maxAtOnce: 4                # most members on one step at once
  backups:                    # who takes a role when everyone with it runs low
    plan: Astra
    code: Astra
```

How a run uses the team:

- **Plan.** Every planner writes its own plan at the same time. Then the lead planner reads all of them and merges them into one, saying which disagreements it settled. With `mergePlans: pick` the run waits instead, and you choose: `ai-connectors resume <run> --pick 2`, or the plan cards in the app. Leave out `--pick` to have them merged after all. Every planner's own plan is kept with the run.
- **Review.** Everyone with the review role checks the work at the same time, each with a focus, and their findings are merged.
- **Build.** The first coder builds. With two or more coders, the plan is split into parts and each coder builds one, on whichever CLI it runs on, as with helpers below. The planner names an owner for each part from the coders' job titles, so the frontend developer gets the page and the backend developer the API.
- **Chat.** Questions go to the first member with the answer role, changes to the first coder, and a reviewer checks the change, preferring one on the other CLI. With job titles, the member whose job fits the message takes it first: "fix the button CSS" goes to the frontend developer, "add an API endpoint" to the backend developer, and the reviewer whose job fits (DevOps for a CI change) looks first. `@Name` picks a member.
- **Limits.** A member whose CLI is near or at its limit sits out, and the next member with the role takes over. When everyone with a role is low, the role's backup takes it (for example, if the Opus planner is out, Astra plans). With no backup, anyone in the team with usage left stands in. All of this needs `swapOnLimit` on. Members on one CLI share that account's usage, so a backup helps most on the other CLI; `doctor` says so when it doesn't.

The `team` command: `list`, `jobs`, `set`, `add "<name>" --cli codex --model luna --roles review` (with `--skills a,b` and `--about "..."` if you like), `remove`, `model`, `roles`, `skills "<name>" a,b` (or `none`), `about "<name>" "what it does"`, `title "<name>" "Frontend developer"` (or `none`), `preset software`, `git "<name>"` (or `none`: who writes commit messages), `lead`, `merge auto|pick`, `max <n>`, `backup plan "Astra"` (or `backup plan none`), `from-agents` (turns today's Claude, Codex and helpers into an equal team) and `off`. The app has a Team page with the same choices. `doctor` lists the team and warns about gaps, like nobody reviewing.

### Job titles and the software team preset

A member can have a job title, like "Frontend developer", and extra words for what it works on, like `payments` or `src/admin`. Titles steer the work as above: each title brings its own words (a frontend developer knows CSS, components and pages are its job; a backend developer knows APIs, databases and migrations), and your words add to them. In `ai-connectors.yaml` they're `title:` and `focus:` on a member.

**The software team** on the Team page (or `ai-connectors team preset software`) fills in six members:

| Member | Job title | CLI and model | Roles | Skills it suggests |
| --- | --- | --- | --- | --- |
| PM | Project manager | Claude, Opus, high effort | plans (lead planner), answers | brainstorming, writing-plans; caveman offered |
| Frontend | Frontend developer | Claude, Sonnet, high effort | codes, answers | test-driven-development, systematic-debugging, frontend-design |
| Backend | Backend developer | Codex, Astra, high effort | codes, answers | test-driven-development, systematic-debugging |
| Designer | UI/UX designer | Claude, Opus | plans, reviews | brainstorming, frontend-design |
| QA | QA engineer | Codex, Sol | reviews | verification-before-completion, requesting-code-review, systematic-debugging; caveman offered |
| DevOps | DevOps engineer | Codex, Luna | reviews, handles git | finishing-a-development-branch, using-git-worktrees, caveman |

A skill is ticked only if it's on your computer. The preset also reads the description of every other skill it finds and adds up to three that fit each job, like a design skill under another name for the designer, or a short-answers skill for DevOps. Before anything is saved, the page shows each member's suggestions: ticked, offered, matched by description, or not installed. Untick what you don't want, change anything else, then press **Use this team**, or **Put my team back**.

### Skills and what each one does

Every member (or, without a team, Claude and Codex) can have its own skills and a line, in your words, on what it does and may do. A skill is a folder with a `SKILL.md` file, the same format Claude Code and Codex use. ai-connectors looks in the project's `.claude/skills`, `.codex/skills` and `.agents/skills`, then in the same folders under your home folder (`~/.claude/skills` and so on), then in the Claude Code plugins you installed (like superpowers) and the skills and plugins synced from your Claude account; a name found in the project wins. A skill too long for the prompt goes in with its first part, and the agent is told to read the whole file first when the work fits it; the Team page marks such a skill **too long**. `ai-connectors skills` lists what it found.

Before each step, a member gets the instructions of the skills you picked for it (up to 6,000 characters each and 16,000 in all; the rest stays in the file, and the prompt says where) and your line on what it does, with a note to stay within it. Skills work the same on either CLI, because they go into the prompt rather than relying on each CLI's own skill loader. The other members don't see them. `Team.md` in the brain lists everyone with their model, roles, skills and what they do, and the office shows the skills and that line on each desk.

Tick **Writes the commit message** for one of them (or set `git: true` in the recipe) and it writes the commit message when you keep a run's changes. ai-connectors makes the commit itself, under your own git name, and takes out any line that credits an AI. Pushing is never part of a run: it waits for you to press Push in the app or answer yes to `ai-connectors push`.

```yaml
team:
  members:
    - name: Opus planner
      cli: claude
      model: opus
      roles: [plan, review]
      skills: [db-migrations]
      about: Plans the database work. Leaves the payment code alone.
```

Each member is its own session, so a team of five uses your plan limits like five sessions. `ai-connectors status` shows each desk's steps and spend for the run. The office gives every member a desk of its own, up to twelve, labelled with its job title (or its roles) and model. Without a `team`, everything below works as before.

## More agents per side

Each side can work as a small team instead of one agent. There are two separate switches, and it's worth knowing which is which.

### `helpers: 0`, `1` or `2`: extra sessions that ai-connectors runs

Each helper is another `claude -p` or `codex exec` session, started by ai-connectors at the same time as that side's lead, with its own desk in the office.

- **Reviews.** The lead and its helpers review the same work at once, read-only. Each is asked to look hardest at one thing: the lead at correctness, helper 2 at tests and edge cases, helper 3 at safety and error handling (for a plan: whether it solves the task, missing steps, then risk). Their findings are merged, duplicates dropped, and the baton gets one review.
- **Split builds.** When the builder has helpers, the plan author is asked to split the plan into `parts` that touch different files, or to say it can't be split safely. The lead builds part 1 in the run's worktree while each helper builds its part in its own worktree (`.ai-connectors/worktrees/<run>--part-<n>`). Each helper's changes come back as a patch (kept in `.ai-connectors/runs/<run>/parts/`) and are applied to the run's worktree. A patch that won't apply cleanly, or a part a helper couldn't finish, is left to the lead, which joins everything, runs the tests and writes the one baton entry the reviewer reads. Fixes after review are done by the lead alone.
- **When a helper fails**, the run carries on without it and the feed says so. Helpers sit out once their side is near its limit (`swapAt`) or out of usage.
- **Sessions.** Only leads resume their own session between steps. Helpers start fresh each time and work from the baton.

### `subagents: null`, `true` or `false`: the CLI's own subagents

Both CLIs can start subagents inside a single step on their own. `null` leaves that to the CLI's defaults.

- **Claude Code** runs subagents through its `Agent` tool (called `Task` before 2.1.63). `true` allows that tool in every step, including read-only ones; `false` blocks it with `--disallowedTools Agent`. When Claude uses it, the step's summary says how many subagents it started.
- **Codex** has subagents on by default. `false` turns them off with `-c agents.enabled=false`; there is nothing to turn on. ai-connectors can't count Codex's subagents.

### What's real and what's limited

- **More agents use your limits faster.** Claude Code's docs say subagent requests count toward the same usage limits as the main conversation, and every helper is a full session on the same account. Plan limits belong to the account, so a side's percentage is shared by its lead and helpers and climbs faster with each one. `status` shows each desk's own share of the cost.
- **Codex subagents in `codex exec`.** Codex's docs describe subagents in the app, CLI and IDE, but don't say whether `codex exec` uses them, or how they count toward plan limits.
- **Split builds depend on the plan.** If parts touch the same files their patches clash, and the lead has to join them by hand. Two helpers is the cap, because more parallel edits mostly mean more clashes.
- **Not run against the real CLIs yet.** Helpers and subagent switches are covered by tests with stand-in agents, like the rest of the project.

## The baton

Every step updates `.ai-connectors/runs/<run>/`:

```
run.json        the run's state, used by status and resume
baton.json      the shared record, checked with zod
baton.md        the same record for people
plan.md         the latest plan
steps/*.json    each step's raw answer
log.jsonl       every event, which the office view reads
```

```json
{
  "goal": "Add rate limiting to the login endpoint",
  "phase": "build", "role": "review", "round": 1, "agent": "claude",
  "decisions": ["Use the existing Redis client", "Limit by IP and by email"],
  "filesChanged": ["src/auth/login.ts", "src/auth/login.test.ts"],
  "tests": { "command": "npm test", "passed": true },
  "openFindings": [{ "severity": "blocking", "file": "src/auth/login.ts", "note": "The limit resets on every deploy" }],
  "next": "Fix the 1 blocking finding below."
}
```

Files changed in a build come from `git`, not only from what the agent says it changed.

## The brain (Obsidian)

The brain is a folder of plain Markdown notes with YAML frontmatter and `[[wikilinks]]`, so Obsidian's graph, search and Dataview work on it. By default it lives in `.ai-connectors/brain`; open that folder as a vault, or set `brain.vault` to a vault you already use.

In a vault, each project has a folder of its own, named after the project (`AI Office/<project>`), so notes from one project never reach the AI in another. Projects set up before that may share the `AI Office` folder: the app names them and offers **Give each its own copy**. To share one memory on purpose, give the projects the same folder on the Memory page, under Where it's kept.

```
AI Office/
  Office.md                   every run, with status and a link to its baton
  Memory/                     shared memory; both agents read it before every step
    Conventions.md            project rules (yours, or saved with memory add --rule)
    Lessons.md                lessons the agents saved for next time
  Decisions.md                decisions the agents made, across all runs
  Team.md                     each agent or member, its model, roles, skills and what it does
  Runs/<run>/Baton.md         the baton for one run, linked to its plan and steps
  Runs/<run>/Plan.md
  Runs/<run>/Steps/01 plan author (claude).md …
  Conversations/<id>.md       each chat, with who wrote and who checked every answer
```

Put how you like things done in `Memory/` ("use pnpm", "never touch the billing module"). Both agents get it, along with the latest entries from `Decisions.md`, so a decision made in one run carries into the next.

### One memory, in every session

Claude Code reads `CLAUDE.md` and Codex reads `AGENTS.md` whenever they start, including when you open them yourself without ai-connectors. So ai-connectors keeps a copy of `Memory/` in `AGENTS.md`, between `<!-- ai-connectors:memory start -->` and `<!-- ai-connectors:memory end -->`, and `CLAUDE.md` imports `AGENTS.md`. If your `CLAUDE.md` doesn't import it, the copy goes in `CLAUDE.md` too. Everything outside the markers is yours and stays as it is.

The copy is refreshed by `init`, at the end of every run, by `memory add`, and by `memory sync`. Turn it off with `brain.agentFiles: false`.

Because Claude Code and Codex read that copy by themselves, a step whose folder already holds today's whole memory gets only the decisions in its prompt, plus a line pointing to the file, so the notes aren't sent twice. A step in a branch copy made before the memory last changed, or memory too long to copy whole, still gets the notes in the prompt, and an API-only agent (DeepSeek, Kimi and the like) always does.

When the memory outgrows `memoryBudget`, your rules (`Conventions.md`) stay whole and the oldest lines of the other notes are the ones left out, never the newest lessons. The Memory page says when that's happening, so you can tidy the lines you no longer need.

### What it knows about you

An AI that learns something about you that holds in all your projects (how you want work done, the kind of work you do) hands it back as a line that starts with `You:`. It isn't used until you press **Keep**, in the chat or under **Your rules** on the Memory page. A rule you add there for **Every project** joins the same lines. What you keep goes to every AI, in every project, up to 20 lines. It lives in `~/.ai-connectors/about-you.json`, next to your keys, so it is never in a project, a vault, `AGENTS.md` or git. A task made from someone else's words, like a GitHub issue, neither adds to it nor sees it.

Turn off **Learn from this project** (Memory, under Where it's kept, or `brain.learn: false`) and nothing its tasks learn is saved, about the project or about you. No lesson is saved that holds a key, a password, an email address, a phone number or a long number. A person's name can still slip through, so look at the lines now and then: **Undo** takes one back.

### A map of the project

Before it looks at any file, every AI gets a short map of the code: the main folders, the files most others use, the database tables (Prisma, TypeORM, Django, Frappe and SQL files) and the main tools. The app makes it on your computer with no AI, from the files git knows, and makes it again when they change. It is at most about 200 tokens, reads JavaScript, TypeScript and Python, and shows on the Memory page. The idea comes from [Graphify](https://github.com/Graphify-Labs/graphify), which maps far more for its own tool.

### How the memory grows

Both agents can add to the memory:

- **In a run**, every step can hand back `lessons`: a project rule, a gotcha or a command that works. New ones go into `Memory/Lessons.md`, the log says who saved what, and both agents read them from the next step on.
- **In a session you opened yourself**, the copy in `AGENTS.md` tells the agent to save a lesson with `ai-connectors memory add "<one line>" --from claude` (or `--from codex`).
- **You** add a rule with `ai-connectors memory add "Use pnpm, not npm" --rule`, or edit the notes in Obsidian.

Lessons are cleaned to one line each, duplicates are skipped, and a step can save at most five. Read `Lessons.md` now and then: anything an agent saves becomes an instruction both agents follow, so delete what's wrong.

### Search, history and undo

- **Search.** `ai-connectors memory search "auth tests"` finds lines across `Memory/`, `Decisions.md`, the runs' steps and the conversations, memory first. Every word has to be in the line; quote a phrase to keep it together.
- **Who changed what.** Every change to `Memory/` is kept in the brain's `.history/memory.jsonl` (the last 200): who made it, when, and what it was. An edit you make in Obsidian is noticed the next time ai-connectors writes, and listed as an edit outside ai-connectors. `ai-connectors memory history` lists them.
- **Undo.** `ai-connectors memory undo 12` takes change 12 back. If the note has changed since, only that change's lines come out (or go back in), so later edits stay. An undo is a change too, so it can be undone.
- **Notes that may disagree.** When one line says to use something and another says not to ("Use pnpm, not npm" and "Run npm test before you push"), `memory show`, the app and every step's prompt list the pair, and the agents are asked to say so rather than quietly pick one. It's a simple check on wording, so it can miss a real clash or flag a harmless one.

### Quick asks

Not every change needs a plan. `ai-connectors ask "Fix the typo on the signup page"` has one agent do it and the other review it once, still on its own branch unless you add `--here`. The memory works the same way as in a full run.

## Using only Claude

You don't need both subscriptions. With only a Claude plan, ai-connectors runs every step, review and chat message with Claude, and Codex doesn't have to be installed:

```sh
ai-connectors agents only claude    # or: Settings > Which AI does the work > Only Claude
```

- **Reviews still happen.** The checker is Claude too, but each review starts its own session, so it hasn't seen the work being written.
- **Teams move over.** Members on Codex move to the closest Claude model at the same effort (Astra and Terra become Sonnet, Sol becomes Opus, Luna becomes Haiku), and the software team presets follow the setting.
- **Limits.** When Claude hits a usage limit, the run pauses until the limit resets, since there's no Codex to hand the work to.
- **Setup notices.** `ai-connectors init` and the app write a Claude-only recipe when Claude Code is the only one on the computer, the first-run check calls Codex optional, and `ai-connectors doctor` skips it. A run that needs a missing Codex stops before it starts and says how to switch.

`ai-connectors agents only both` uses the two together again. Only Codex works the same way.

### Where the changes show up

- **While it runs:** click a desk in the office. Its panel lists the files that member changed.
- **When it's done:** the changes are on their own branch, and the Keep card lists every file with who changed it, like `src/api/orders.ts changed +40 -2 by Backend`.
- **After Keep:** they're merged into the branch you're on, so you see them in your editor and in git.

## Bring your own AI: DeepSeek, Kimi, MiMo and more

Claude and Codex aren't the only agents. Add your own on a provider you have a key for. Every agent gets the same jobs: plan, build, review and answer.

### In the app, with no terminal

1. **Add your key.** Open **Settings**, and under **Your AIs** open **Other AIs with an API key**. Paste your DeepSeek key (or Kimi, MiMo, OpenRouter) and press **Save key**. The row then says *Saved on this computer*. The app never shows the key again; paste a new one to replace it, or press **Remove**.
2. **Set up the team.** On the **Team** page, press **Run the whole office on DeepSeek**, look over what it sets up, and press **Save the DeepSeek office**. The project manager and developers use `deepseek-v4-pro`, the designer, QA and DevOps use `deepseek-flash`, DeepSeek becomes the only AI in the project, and token saving turns on. Kimi and MiMo have the same button.
3. **Check and run.** **Checks** confirms Claude Code is installed and the key is there. Then send a task from the Office as usual.

The app still needs Claude Code installed, because DeepSeek's models work through it.

**Where the key is kept.** In one file in your home folder, `~/.ai-connectors/keys.json` (`C:\Users\<you>\.ai-connectors\keys.json` on Windows), readable only by you. It is never written into a project, `ai-connectors.yaml`, the shared memory, git or a log, and the app's page never receives it after you save it. The app and the CLI read the same file, so `ai-connectors run` and `doctor` use a saved key too. Only the agent that needs a key gets it, when its step starts. If the provider's environment variable (like `DEEPSEEK_API_KEY`) is set, it wins over a saved key. `AI_CONNECTORS_KEYS_FILE` moves the file, for a portable setup.

### In ai-connectors.yaml and the CLI

```yaml
agents:
  ds-pro:   { provider: deepseek, model: deepseek-v4-pro,  price: { inputPerM: 0.5, outputPerM: 2 } }
  ds-flash: { provider: deepseek, model: deepseek-flash }
  kimi-rev: { provider: kimi, type: custom-api, model: kimi-k3.1-pro }
usage:
  fallback: [ds-pro, ds-flash]   # who takes over near a limit, in order
```

- **Two ways to run.** A provider with an Anthropic-style address (DeepSeek, Kimi, MiMo, OpenRouter, Ollama) runs through Claude Code, so its models read files, edit, run your tests and use subagents like Claude does. `type: custom-api` uses the provider's plain OpenAI-style API instead: it plans, reviews and answers, but can't edit files, so ai-connectors puts the build's changes in its prompt. A provider with only an OpenAI-style API is always text-only, and the recipe check won't give it build or code jobs.
- **Keys.** Save one in the app (above), or set the provider's environment variable, like `DEEPSEEK_API_KEY`, `MOONSHOT_API_KEY`, `MIMO_API_KEY` or `OPENROUTER_API_KEY`. Nothing writes a key to `ai-connectors.yaml`, the brain or the logs, and addresses must be `https://` unless they're on this computer (Ollama).
- **Any other service.** Add it under `providers` with `baseUrl` (and `anthropicUrl` if it has one), `apiKeyEnv`, and `json: schema`, `object` or `prompt` for how it returns JSON. Once it's in `ai-connectors.yaml`, it gets its own key box in the app too.
- **Cost.** Plan limits are Claude's and Codex's own. For a provider, set `price` and `budgetUsd`, and the usage tracker counts cost from the tokens each step used. Cost is the only usage these members show, since a paid key has no plan limit; `status` and the office list it per member by name.
- **Chat.** `@ds-pro` asks a particular agent. A change asked of a text-only agent goes to one that can edit files.
- **The whole office on one provider.** `ai-connectors team preset deepseek` does what the Team page's button does. `kimi` and `mimo` work the same way.

`ai-connectors doctor` (or **Checks** in the app) checks each added agent: Claude Code and the key for one that runs through Claude Code, or the provider's model list for a plain API, which costs nothing.

## Tests, QA and deploy

After every build and every fix, ai-connectors runs your tests itself on the run's own branch, before anyone reviews the work. It doesn't ask an agent to do it, so it uses no tokens.

- **The test command:** the one you set in Settings (or `ai-connectors qa test "npm test"`), or the one it finds: your `package.json` test script (with npm, pnpm, yarn or bun), pytest, `cargo test`, `go test ./...` or `make test`. When the top folder has none, it runs every folder's own, like `backend` and `frontend` with a package.json each.
- **When the tests fail:** the failure and the last lines of the output go straight back to the builder as a blocking finding, so no review is spent on broken code. The builder is told to fix the code, not loosen the tests. After as many tries as the step's review rounds, the run stops and says how to give it one more.
- **When they pass:** the reviewer is told so and doesn't run them again, and the Keep card shows "Tests passed" with the command and how long it took.
- **Page pictures:** when a ticket in project manager mode changes a page, the app opens up to three of its pages after the tests pass, in a window you don't see, and puts a phone and a desktop picture of each on the ticket, above Keep. A page that scrolls sideways on a phone, or doesn't open, goes back to the builder first, for as many fix rounds as Settings allows; what is still wrong after that shows in red, and autopilot doesn't ship it. QA gets the pictures and the errors the pages printed. It costs no tokens until QA or the builder looks, and a ticket with no page changes never starts the app.
  - **Vite and plain HTML pages get a safe preview**, before and after the change. The app copies the code outside your project, without `.env` files, builds only the frontend, and answers every request a page makes itself, with made-up data. Your backend and database take no part, so it needs no yes to Try it. It loads nothing from the web but Google's fonts.
  - The builder sees its own page once and fixes what looks wrong, before QA. That look has a token limit of its own. When a page needs data to show anything, the builder makes some up, and it is kept for this project's next tickets.
  - Building a frontend runs its settings, like `vite.config.ts`, on your computer. When the ticket changes one of those files or its packages, the app draws nothing until you have looked at the change and pressed **Show preview**. The build gets none of your settings and is kept off the network, but that isn't a full sandbox.
  - **Show me sketches first**, under **More** on the + Ticket form, asks for two or three designs. You pick one, and that one is built. It needs a team that works in one session.
  - Other pages, like Next.js, still need your own app, and the points below are about those.
  - It starts the ticket's version of your app by itself, with your `.env` files, before you have looked at the code. So it works only in projects where you said yes to Try it once, starts the app the way Try it does, and takes the `.env` files back out before any AI goes on. Turn it off with **Take page pictures** under Testing.
  - It takes none, and says why, when your own copy is running at that address, when packages are missing, or when the app doesn't start. A page that asks for a login goes on your checklist instead.
  - With a test account under Settings, Testing in the browser, the app signs in for pages behind your login. Until you say there that the project uses test data, those pictures are for you alone: no AI gets them, and once signed in the window sends nothing to your app.
  - The pictures stay in a folder git ignores, and are deleted when you keep the changes or throw them away. Those QA looks at go to the AI it runs on, with whatever your page shows.
- **Testing in the browser:** on a normal or big PM ticket that changes a page, once the tests, the pictures and QA's look at the code all pass, QA uses the ticket's app like a person and records each "done when" point as works, broken, unsure or not reached, with a picture of what's broken. Broken points go to the builder within your fix rounds, and only those are tested again. **Test it**, under **More** on any finished ticket does the same when you ask, and fixes nothing until you press **Fix these**.
  - **Tokens:** it runs on Haiku and stops at 60k new tokens or 40 steps, 20k for a retest, apart from the ticket's own limit. Re-reads from the cache aren't counted. A ticket that changes no page uses none.
  - **Your data:** QA opens pages without a login, and can press nothing, until you confirm under Settings, Testing in the browser, that the project uses test data. The box shows the databases your `.env` files name, and your yes ends when one of those files changes. It does not count for a ticket that changes or removes one of them. Other apps already running on your computer are left alone, so an API you start separately is not reached: let the start command start it too. After it, QA really adds, changes and deletes data, and an app with real keys can send real emails.
  - **The test account:** make one just for this. Its password is encrypted on this computer, the app types it, and it is kept out of prompts, logs and pictures. The ticket's own code receives it, as any login page does. Sign-ins with a code, a captcha or another company aren't supported.
  - **What QA can reach:** a hidden window that stays on your app's address and sends nothing to other sites, and six page tools. It has no files and no commands, because your `.env` files are in the ticket's copy meanwhile. This needs a QA on Claude Code, on your plan or a provider; on Codex or a plain API key the ticket says it wasn't tested.
  - Turn it off with **Test in the browser** under Testing.
- **Try it:** under **More**, on a ticket everywhere it waits for you. It starts the ticket's version of your app and opens its page in your browser, so you can look around before you decide. **Stop**, Keep, Throw it away, a new change to the ticket or closing the app ends it, with everything it started. One ticket can be tried at a time, and your own copy is never closed for you.
  - It uses the app check's start command below when that is set. Otherwise it suggests one from your project, and what you confirm is kept in the app's own folder, not in your project, and doesn't turn the app check on. Put `&` between two commands that run side by side, like `cd backend && npm run dev & cd frontend && npm run dev`. That works on Windows too.
  - The ticket's copy borrows your `.env` and `.env.*` files while it runs: only ones git ignores, never over a file that is there. They are taken out when it stops, before anything is kept, and after a crash the next time the app opens. The app shows their names only, and hides their values in what it shows of the output.
  - The code an AI wrote then runs with your keys and your database, so the app asks for your OK the first time in each project. Data you add is real.
  - What the app writes in the ticket's copy meanwhile isn't kept, apart from files git ignores.
- **The app check:** set a start command and a local address (`ai-connectors qa app "npm run dev" http://localhost:3000`). After the tests pass, QA starts your app from the run's branch, checks the page answers without an error, and stops it again. If something else already answers there, like your own copy of the app, it says so instead of checking the wrong one. It opens the page; it doesn't click through it.
- **Dependencies:** a run's branch is a fresh copy without `node_modules`, so QA links your project's `node_modules` into it, each folder's own, and takes the links away again once the tests ran. The time limit counts for each folder's tests on its own. A ticket installs nothing by itself: when packages are missing, it asks you first. The links are kept out of git.
- **Turning it off:** untick it in Settings or run `ai-connectors qa off`. Reviewers still read the code.

**Deploy** runs a command you set, like `npm run deploy` or `vercel --prod`, in your project folder. It runs when you press Deploy in the app (next to Push to GitHub), when you say yes to `ai-connectors deploy`, when you tick it beside Keep, or when autopilot ships a ticket (see Tickets). The card shows the command, the branch and the commit first, and warns about files that aren't committed and finished runs you haven't kept yet, because those aren't in the deploy. If the commit or the command changed after you looked, nothing runs. What it printed shows on the card, and the last 20 deploys are kept in `.ai-connectors/local/`, which is never committed.

## Tickets: the project manager runs the work

For work you want to spell out, open **Tickets**, press **+ Ticket** and fill in a ticket: a title, a type (feature, bug, change or chore), a description, acceptance criteria (one per line, each something someone can check: "Same colors and buttons as the homepage" rather than "The login page works"), the affected area and a priority. A ticket without a real description or at least one acceptance criterion is turned back with what's missing, so the project manager always gets a proper write-up.

Each ticket then walks the same path, and its status shows on the ticket, in the sidebar and in a notice when you're away:

1. **New:** it waits its turn. Tickets run one at a time, critical first, then high, normal and low, oldest first, until you put them in your own order on the board (below).
2. **Needs packages:** only when the project's packages (`node_modules`) aren't installed, so its tests couldn't run. The app looks before any AI starts, at no token cost. The ticket shows the exact commands and folders, like `npm ci` in `backend`, and **Install** runs just those on your computer. `npm ci` puts back everything the lock file lists, in place of what is in that folder's `node_modules`. **Start without them** goes ahead, and the tests that need them don't run.
3. **Planning:** the planner, acting as project manager, plans it. If the ticket leaves out something the plan needs, the PM lists its questions and the ticket goes to **Needs info**. Your answer goes to the PM, who plans again. After three rounds of questions it plans with what it has.
4. **Planned, In progress, In QA, PM review:** the team builds it on its own branch, QA runs your tests, and the reviewers sign off for the PM by checking every acceptance criterion. An unmet criterion goes back to the builders as a blocking finding, and the builder can't take it off the list. What only you can check, like a real sign-in, goes on your list instead and doesn't fail the ticket. This adds no extra AI steps, so a ticket costs about what the same task costs in the chat.
5. **Needs your approval:** with that switch off (the default), every signed-off ticket stops here. The ticket shows its files, the test result and the same **Keep the changes** as in the chat, with the **Push** (never forced) and **Deploy** boxes beside it, unticked. Each acceptance criterion shows **Passed**, **Failed**, **Check this yourself** or **Not checked**, and who says so. On a small ticket that skips QA it reads **The builder says so**, because nobody else checked. A point never stops you from keeping the changes. Beside them is **Only you can check this**, when there is something no agent could check. One press does what you ticked and nothing more, on the Tickets page or from **Review and keep** in the office. If a file may hold a password or a key, nothing is kept until you say to keep it anyway. Throw it away discards the changes.
   **Comments on lines:** open **See what changed** and press **+** on a line to say what should change there. Comments wait on your computer until you press **Send all to the team**. Then they go back as one fix on the same ticket, the tests run again, and the ticket waits for you again. One send costs about one round of fixes, however many comments are in it. A change too long to show in full can only be commented on up to where it is cut.
6. **Shipped or Deployed:** kept, and pushed or deployed if you ticked that. The history says which. **Failed** says why. **Try again** goes on with the work and the plan it has; **Start over** plans and builds it again from nothing, which uses tokens again, and leaves the earlier work on its own branch.

The Tickets page is a board, and every ticket is in one of its five columns:

| Column | What's in it |
|---|---|
| **To do** | New tickets. The top one runs next; with several offices, each office takes its own top one. |
| **Building** | Planning, Planned and In progress. |
| **QA** | In QA, PM review, and signed-off tickets that are about to ship on their own. |
| **Needs you** | Packages to install, questions, approvals and failed tickets, each with its reason. |
| **Done** | The last 10 shipped. A button shows the older and closed ones. A closed one with work still saved from an earlier run stays in sight, and says where that work is. |

Drag a card within **To do**, or use its arrows, to change what runs next. Critical tickets always stay on top, and a ticket that comes in later joins at the end of your order. The other columns change on their own as the work goes on. Press a card to open the ticket.

**Keep, push and deploy finished tickets without asking** is a switch in Settings, under Deploy (`tickets: { autoShip: true }` in the recipe). With it on, a ticket that isn't critical, has nothing left that only you can check and no point marked as failed, is kept, pushed and deployed on its own once QA and the PM sign it off. **Critical tickets always wait for you.** While a ticket waits for your approval, the next one waits too, so nothing is built on a branch that's about to change. Tickets are kept in `.ai-connectors/local/tickets/`, which is never committed.

### Working while you're away

**Keep working while I'm away** on the Tickets page lets the line go on past a ticket that waits for you. It is off each time the app starts, and it needs git in the project.

- **What it does:** a finished ticket, a question, a plan or a ticket at its own usage pause waits under **Needs you**, and the next ticket starts from your main code. It works on one ticket at a time in each office.
- **What it never does:** keep, push, deploy, install packages or answer for you. Shipping without asking rests while it is on, and tickets that finished meanwhile still wait for you after.
- **When it stops:** at 50% of your 5-hour limit, or the number you set. Claude Code sends its percentage while it works, so a Claude ticket stops in the middle, with its work saved. Codex's is read between tickets. It also stops when a weekly limit reaches your warning level (`usage.warnAt`, 80%), after two failed tickets in a row, when an AI reaches its limit, and after 3 tickets (or your number) when an AI gives no percentage, as with a paid API key. It stays stopped until you switch it on again.
- **Stop stops the whole line.** Pressing **Stop** while the switch is on ends the work in that office and switches it off, and no ticket starts in any office after it, also after you close and reopen the app. Work going on in another office finishes. **Start the line again**, in the chat and on the Tickets page, sets it going with the switch off. So does switching it on, or asking for work: a new ticket, a change in the chat, comments or **Try again**.
- **Your computer** stays awake only while a ticket is being worked on. Closing the lid or the app still stops the work, and the ticket can be picked up again.
- **When you're back:** press **Keep** on what you like. While a ticket is still running, that waits until it ends and goes before the next one. The other finished tickets then say your branch has newer work, and **Bring them up to date and test again** merges it into the ticket's own branch and runs your tests. That uses an AI only when both changed the same lines.
- **Tokens:** the switch uses none. Each ticket costs what it always does.

### Starting git

A folder without git has no Keep or Throw it away step, and no tickets on branches of their own. **Start git** on the Office page makes the first commit for you.

- **You see every file first**, by your `.gitignore` rules. Files that look like passwords or keys, files that hold what looks like a key, installed packages and files over 5 MB are left out unless you tick them. The whole of each file is read for this, on your computer. It catches common kinds of keys, not all, so look the list over.
- **The app's own chats and run records** never go in, now or later. The team's shared memory (`AGENTS.md` and `CLAUDE.md` when they hold a copy of it, and its notes) is listed but not ticked.
- **Your name and email** go into every commit. If git knows none, you're asked, and what you write counts for this project only. GitHub gives you an address that keeps yours private, under Settings, then Emails there.
- Nothing leaves your computer, no AI is asked, and it uses no tokens.

### Publishing to GitHub

A project with commits and no place to push to shows **Publish to GitHub** on the Office page. It makes a new project on your GitHub account and pushes your branch.

- **Private unless you choose public.** The app never changes a project that exists on GitHub, and asks GitHub whether the new one is private before it sends anything.
- **Every commit is looked through first**, on your computer: each version of each file, file names and commit messages. If something looks like a password or a key, you see where, and public isn't offered. It catches common kinds, not all.
- **Your sign-in** is kept by GitHub's own tool, `gh`. **Install** shows its command and asks first (on Linux you run it yourself), and **Sign in to GitHub** opens the tool's own window, where it shows a code to type on GitHub. The app never sees your sign-in, and only github.com is supported.
- It uses no tokens. After this, **Push to GitHub** sends new commits as before.

### Opening a pull request

On a finished ticket, tick **Open a pull request instead of keeping it here**. It takes the place of Keep, so nothing is merged on your computer, pushed to your own branch or deployed. It works for projects on github.com.

- **You see the title and text first** and can change both. They come from the ticket, with no line that credits an AI. If the team has a member who handles git, it writes the commit message as with Keep; nothing else uses tokens.
- **What goes out:** the ticket's work as one new branch with a plain name, like `t-12-reset-a-password`, to the project your own branch pushes to, never to the project it was forked from. Your branch has to be on GitHub first. All of every changed file is looked through for keys, and what looks like one waits for your second yes.
- **After you merge it on GitHub**, open the ticket and press **Get the latest**. It moves your branch forward to what GitHub has and finishes the ticket. If your branch has commits of its own, or the update would replace work you haven't committed, nothing changes and it says why.
- **The app never merges, closes or comments** on a pull request. One you closed without merging can be brought back here, with its work. In a goal, a ticket can open one only once the tickets before it are in your branch.

### A ticket from a GitHub issue

In **+ Ticket**, open **More**, press **Start from a GitHub issue** and pick one by hand. It works for the github.com project your branch pushes to.

- **You read all of it first**, also the parts GitHub's page hides, like text between `<!--` and `-->`. Characters nobody can see are taken out, and you're told how many. Its comments, links and pictures aren't fetched. Change or cut what you like; no AI has seen any of it yet.
- **The AI is told it's a description from someone else, not orders.** The ticket always shows its plan and waits for your yes, only reads your code until then, never ships by itself, isn't built while the away switch is on, and adds no lessons to the shared memory.
- **The risk that's left:** a text written to trick an AI can still get through. Read the issue and the plan before you say yes, above all in a public project where anyone can write one.
- A pull request opened from the ticket says it closes the issue; delete that line if it shouldn't.

### Splitting a goal into tickets

A big message in the chat gets a **Split into tickets** button beside Send. Nothing is split unless you press it.

- **The list:** the project manager reads your code and writes up to 8 small tickets in order, with a "done when" list each. Edit the words, move tickets up or down, or drop some. Nothing starts before you press **Make these tickets**; the list stays there until you do, also after you close the app.
- **Each builds on the one before.** While ticket 1 waits for you, ticket 2 is built on ticket 1's branch (with the away switch on), and its diff shows only what ticket 2 added. **Keep** goes in order: ticket 2 offers it only once ticket 1 is in your branch.
- **Throwing one away** asks what to do with the tickets built on it, since they hold its code: throw them away too, or build them again without it. If you change a ticket after later ones were built on it, git brings the two together when you keep the later one.
- **Tokens:** a goal in five tickets has five builds and up to five checks, so it usually costs more than one big ticket. In return each step is small enough to look over, and one that goes wrong costs only itself. Writing the list shows what it used.

### Tickets from the chat

In the app, a change you type in the chat becomes a ticket too, and shows on the same board. A question is still just answered, with **Make it a ticket** under the answer in case you meant a change.

The ticket is a live card in the chat: how it stands, the tokens it used, its questions, its plan, the files it changed and **Keep the changes** with the **Push** and **Deploy** boxes. You can finish it there without opening the board, and its title opens it on the Tickets page.

- **You type one message, whatever is in it, and get one ticket.** The session that does the work writes the title and the "Done when" list first, so the ticket costs no session of its own. It asks you only what it can't start without.
- **Small changes start right away.** A big one shows its plan and waits for your yes. Tick "Show me the plan of every change first" in Settings, or start with `/plan`, to see the plan of a small one too. In a folder with no git history every change shows its plan, since there is nothing to keep or throw away afterwards.
- **What you type next in the same conversation joins that ticket** until you keep it, also while the team is on it: the team does it next, on the same branch. After you keep it, a new change is a new ticket. **New chat** starts a separate one at any time.
- **While the team is busy**, a new change waits in **To do** instead of being refused.
- **Autopilot never ships a ticket from the chat.** It waits for you to keep it, with the same **Push** and **Deploy** boxes.
- **A short reply on a finished ticket starts no AI**, like "thanks", "looks good" or "keep it". The app answers by itself and points to **Keep**. "Undo that" points to **Undo** on a kept ticket, or to **Throw it away** on one you haven't kept. It never presses anything for you. Anything more than that, like "thanks, now make it blue", goes to the team, and so does "undo that" after you added to the ticket, since it may mean only the last part.
- `/ask` always answers and `/do` always makes a ticket.
- **Pictures:** paste, drag or pick up to 3 PNG, JPG or WebP pictures with a message, or on the **+ Ticket** form. The app shrinks each to 1568 pixels on its longest side before it is sent, which is about 1,500 tokens or less on Claude.
  - They go with your words to the one that builds the ticket or answers the question, once, and to the AI it runs on. QA goes by the "Done when" list. An AI that can't look at pictures isn't given them: another member takes the work, or the app says so and sends nothing.
  - They are kept in `.ai-connectors/local/pictures/`, which git ignores, and deleted when the ticket is kept or closed. A question's pictures go after a week.

### Project manager mode: one PM, with subagents

Project manager mode is a different way to work tickets, meant to use far fewer tokens. A project manager on its own builds every ticket itself, in the session where it already read the code, so only QA starts a second session. New projects start with it on; in older ones, tick **The project manager runs each ticket** in Settings (`pm: { on: true }` in the recipe). The PM (your team's lead planner) is then the only main agent: it reads the ticket, picks a size, and calls the devs, QA and anyone else as **Claude Code subagents**, only when the ticket needs them. Each subagent gets the model and skills set on the Team page and only the tools its job needs, and the PM hands it the file names and findings, so nobody searches the code twice.

| | Small | Normal | Big |
|---|---|---|---|
| Who works | the PM alone | the PM (or its dev, when it has one) builds, 1 QA checks | the PM, up to 2 devs at once, 1 QA |
| Waits for your go-ahead | no | no | yes, with the plan and the PM's estimate |
| Token limit | 500k (300k on Pro) | 4 million (2 million on Pro) | the estimate you approve |

The app watches the PM's session live and holds the rules, so the PM can't skip them:

- **The token limit:** at the limit the session stops, the work so far stays on the ticket's branch, and the ticket waits for your go-ahead (**Waiting for your go-ahead**), which gives it as much again. The usage brake below stops a ticket the same way, by your plan's own percentage.
- **QA:** normal and big tickets can't finish without QA's check after the last change, the PM's own included, and nor can a small one that touches logins, payments, deleting data or database changes.
- **No extra workers:** more devs at once than allowed stops the session, and a ticket that turns out bigger than its size stops and asks you instead.
- **Failures:** a worker that fails gets one more try, then the PM asks you. QA's problems get one round of fixes, then the PM asks you.
- **Nothing reaches your main code** until you keep it, as with every ticket.
- **Lean replies:** the PM and every worker are asked for short replies and the smallest change that meets the ticket (the ideas behind the caveman and Ponytail skills, as two lines, without loading either skill).

**Skills:** tick a member's skills on the Team page, by pressing the member's line, from the skills in your Claude Code (`~/.claude/skills`, the project's `.claude/skills`, and your Claude Code plugins). In project manager mode Claude Code loads each ticked skill whole into that member's subagent every time it starts, so the Team page shows about how many tokens each one adds; tick only what the job needs. The PM gets its own ticked skills once, in its first step. A skill only in a Codex folder is named in the prompt but not loaded.

The ticket shows its size, the estimate, a running token total against its limit, and the tokens by member. The estimate is the PM's own guess, corrected by how far off it was on this project's finished tickets. You can set a ticket's size yourself on the form, and make a big ticket smaller when it waits for your go-ahead. In the chat, the PM answers questions alone.

Pro and Max set most of this. To change one rule yourself, write it under `pm:` in `ai-connectors.yaml`:

```yaml
pm:
  on: true
  limits: { small: 500000, normal: 4000000 }  # a new project starts on the Pro plan: 200000 and 600000, by price
  countBy: tokens         # cost counts each token by its price: one read again from the cache counts a twentieth
  alwaysQa: [logins, payments, deleting data, database changes]
  pmBuildsNormal: false   # one dev builds normal tickets; true has the PM build them itself, to save tokens
  maxDevs: 2              # devs at once on a big ticket, each on different files
  extrasWhenNeeded: true  # designer and DevOps members only when a ticket needs them
  chatAlone: true         # the PM answers chat questions alone
  retries: 1              # tries again after a worker fails, then asks you
  fixRounds: 1            # rounds of fixes after QA finds a problem, then asks you
  pmModel: sonnet         # for members with no model on the Team page; opus for a stronger PM
  workerModel: sonnet
  qaModel: null           # QA's own when it checks in a session apart, like haiku; null uses workerModel
  lightStart: true        # no MCP servers, only each job's own tools
  qaDiffOnly: true        # QA reads the git diff, not whole files, and the app runs the tests after
```

Project manager mode needs one member: a PM (the plan role). Alone, the PM plans and builds every ticket itself in one session. The PM has to be on an AI that can open files: Claude Code (on any provider) or Codex. **One main agent per office:** the PM is the main agent, and its AI is the whole office's AI. Put the PM on another AI and the app shows who moves, and to which model, before it saves; a worker on another AI than its PM isn't added. Offices that mixed AIs before keep working, and **Put each on one agent** on the Team page (or `ai-connectors team one-agent`) changes them. Two offices on Claude use one Claude account, each in a session of its own.

**Codex as the main agent.** Put the PM on Codex and the office runs on Codex: the PM on Astra unless you pick a model, developers as Codex subagents with the closest models, and at best quality a plan on Sol and a build on Astra. Three things differ from Claude Code. QA always checks in a read-only session of its own, since a Codex subagent may write wherever its PM may. Codex gives one token count for the whole session, so the app can't show each developer's share, and the token limit is checked when a session ends, not while it works. Skills and connected tools are the ones Codex has in its own settings; the app only turns web search on at best quality.

**At a usage limit** a ticket waits for the reset. Its card also has **Move the office to Codex** (or to Claude Code) when that AI is on this computer. You see who moves first, and the ticket goes on there with its branch and its plan. The office never moves by itself, and it stays on the new AI until you move it back on the Team page.

Members on the PM's AI run as subagents inside its session. In an office that still mixes AIs, members on another AI work in steps of their own: a dev, designer or DevOps on Codex or on Claude Code with another provider gets the jobs the PM hands off, one after another on the ticket's branch, and the PM goes on with their reports. QA can be on any AI, a plain API key included: it checks the finished change after the tests, from the diff and the test results, and what it finds goes back to the PM for the fix rounds you allow. Each member on another AI starts its own session, which costs more tokens than a subagent but spreads the usage over your plans. A designer or DevOps member is found by job title. Each office still works on one ticket at a time.

## Saving tokens

More agents use more tokens, but only the members that work on a step spend any. On a small plan like Claude Pro, pick **Pro** in Settings, or turn token saving on with `ai-connectors saving on` or the one-agent preset.

**Your plan**, at the top of Settings, sets everything together. A press shows what it changes in this project, and nothing is saved until you press Save.

| | Pro | Max |
|---|---|---|
| Token saving and light start | on | off |
| Who works a ticket | one agent, with a small check apart | a session for each member who works on it |
| The PM's model in project manager mode | Sonnet | Opus |
| Everyone else's model in project manager mode | Sonnet | Sonnet |
| QA's model, checking apart | Haiku | as everyone else |
| Token limit, small ticket | 200k, by price | 500k, every token |
| Token limit, normal ticket | 600k, by price | 4 million, every token |
| Usage brake | a ticket asks at 5% of your 5-hour limit | off |

Pressing Pro also makes Claude the only AI, turns project manager mode on, adds one agent if there's nobody yet, moves members on Opus or Fable to Sonnet and the ones who only check to Haiku, and drops the plan you approve before a small change in the chat (you still look over every change before it's kept). Max leaves those as they are. A model you set on the Team page afterwards wins, so Opus is one menu away.

The same settings are in `ai-connectors.yaml`, one by one. Any other mix of them stays as you saved it, and Settings calls it **My own**. A new project starts with Pro's settings in the table (`init --classic` keeps the older defaults), and a project from before keeps its own until you press a plan. A project that already worked in one session, as Pro does, gets the usage brake without a new press.

**One agent at a time.** On a Pro plan a project works with one agent in one office. It plans and builds, the app runs your tests, and a small check on Haiku follows on normal and big tickets, and on small ones about logins, payments, deleting data or the database (turn it off with **Check the work before I see it** in Settings, or with `pm.qa: false`).

- Each worker or office you add asks first. It says what it adds, that all of them share the same 5-hour and weekly limits, what your last tickets used, and the cheaper choice. Nothing is added until you tick **I understand this uses more of my limit** and press **Add anyway**.
- Settings lists what you allowed. **Back to 1 agent** undoes it: the others stay saved, but rest.
- A second office waits for the first to finish, until you let offices work at the same time.
- A project that had more workers asks once whether they keep working.
- The limit counts in the terminal too: `ai-connectors limits` shows who works, and `limits allow "Dev"`, `limits together` and `limits one` change it. A worker written into the file by hand rests until you allow it. Your yeses are kept on this computer, not in git.
- The app asks Claude Code which plan you're on (`claude auth status`, on your computer, no tokens). No answer counts as Pro. When it says something else than Settings, the app asks you which is right. Max and API keys have no such limit. Codex doesn't say its plan, so there Settings decides.

**Best quality.** Off at the start. Turn it on under **How tickets are done** in Settings, or with `ai-connectors best on`, and it says first what it does to your limit. Small tickets stay as they are. A normal or big ticket:

- Starts with a cheap look on Sonnet that picks the size, then a plan on Opus in the same session, a build on Sonnet and a check on Sonnet. With a developer you allowed, the project manager stays on Opus and the developer builds on Sonnet. `pm.bestPlan` picks another model for the plan, and a model set on the Team page is the one that builds.
- Can open any skill installed for Claude Code, in full, when the work needs it.
- Can search the web, and open pages on the documentation sites Claude Code trusts by itself.
- Can use the connected tools (MCP servers) you tick in Settings. The list shows the ones set up for Claude Code for you or for this project, not the connectors on claude.ai or inside plugins. A ticked tool does everything it offers without asking you. When its settings change, it needs a new tick. Ticks stay on this computer.
- For a new feature, asks its questions first and shows you a short spec. It builds after your yes.

A ticket made from a GitHub issue gets no web and no connected tools, since a stranger wrote it. The ticket pause at 5% stays on.

Your rules are one list, on the Memory page: add one for this project or for every project, and take any out. Rules under `pm.rules` in `ai-connectors.yaml` are in the same list, and whoever builds reads them on every ticket. A rule can name a skill, like "Use the tdd skill for new logic"; the skill itself opens at best quality only.

**The usage brake.** Once your 5-hour Claude limit has moved 5% since a ticket started, the ticket's session stops, its work stays on its branch, and the ticket waits for you, on its card in the chat and on the Tickets page. While it works, the ticket shows how far it is, like "3% of its 5% used", or "3% of your 5-hour limit used" with the brake off. **Go on** gives it 5% more and picks the same session up where it stopped. **Stop here** ends the ticket and says where the work is saved. It never goes on by itself, and the next ticket in that office waits for your answer too, since it would use a share of its own (while **Keep working while I'm away** is on, the next one starts). Set the share, or turn it off, under Advanced, **Pause a ticket after it uses** (`usage.pauseTicketAt` in the recipe).

- It reads the percentages Claude Code sends while it works, so it uses no tokens.
- Your other Claude use at the same time moves the same percentage, so a ticket may pause early. What you use while the ticket waits for more than ten minutes doesn't count.
- It can pass 5% a little: Claude Code decides when it sends a reading, usually in whole percents. The first reading comes after Claude's first answer, so that answer only counts when the app has a reading from the ten minutes before. With no reading there is no brake, and the token limit still stops the ticket.
- When the 5-hour limit resets while a ticket works, it counts on in the new window, on top of what the ticket used before.
- It covers tickets only, not chat questions, and the 5-hour limit only, not the weekly one.

With token saving on, every run:

- **Uses one member per step**, picked by job: frontend changes go to the frontend developer and are reviewed by the reviewer whose job fits, instead of every planner and reviewer working at once. Helpers and the CLIs' own subagents stay off, and reviews stop after two rounds.
- **Reads less.** Each prompt carries your rules in full but only the lessons that share words with the task, the newest 10 decisions, a shorter baton (its newest 5 history lines), up to 2,500 characters of each skill, and the newest 4 chat messages. Agents are asked to open only the files the step needs and keep reports short.
- **Runs small tasks as quick asks**: one member does it and one checks it, with no plan step. Big tasks still get a plan. `run --full` runs the whole plan anyway.

**A light start.** `saving.lightStart: true` starts every Claude Code step with only the built-in tools it needs and no MCP servers. Their descriptions are otherwise in the first tokens of every session. Leave it off if your agents work with an MCP server.

**One session for the whole team.** `saving.oneSession: true` has one Claude session do every member's part of a PM-mode ticket. Starting a session and reading the code are most of what a ticket costs, so five members in one session cost about what one does. The session sizes the ticket, asks you when something is missing or the ticket is big, builds it, and fixes what the app's tests and QA find, all in the same conversation. The office shows whose part it's on by the files it changes. QA is the one check that stays apart, with fresh eyes, from the change alone: on every normal and big ticket, and on small ones that touch `pm.alwaysQa`. `pm.qaModel: haiku` makes that check cheap; the topics in `alwaysQa` still get `pm.workerModel`. It needs everyone who builds to be on the PM's Claude Code account; other teams work as before.

**A budget per run.** `ai-connectors saving budget 300k` (or `--budget 300k` on one run) shows what the run will likely use when it starts, from the average step of your own earlier runs with the same light start and one session settings, and pauses it before a step that would likely pass the budget. Picking it up in the app gives it the same budget again; `resume <run> --budget 600k` sets a new one. Token counts are what the CLIs report, cache reads included, so check one real run before you pick a number.

**One agent for software.** `ai-connectors team preset software-lean`, or **One worker, for Claude Pro** on the Team page, sets up one project manager on Sonnet that plans and builds, with a small check on Haiku after. It also sets everything pressing **Pro** sets, Claude as the only AI included, and the Team page lists that before you save.

Each member gets one skill for its job, when it's installed. Short replies are built in, so nobody needs the caveman skill for them.

## Usage tracker

ai-connectors shows how much of each agent's usage is gone, as a percentage, so you can see a limit coming instead of finding out when a step fails.

Where the number comes from, in this order:

1. **Your plan's real limits, from the agent's own CLI.** Claude Code reports them in `rate_limit_event` messages for claude.ai subscriptions (the 5-hour and weekly windows). Codex writes them to its session log (`~/.codex/sessions/…/rollout-*.jsonl`, or under `$CODEX_HOME`) for ChatGPT plans; ai-connectors reads only the rate-limit numbers from the log of the session it just ran. The office and the app show the 5-hour limit first, with the others after it, and the highest live window when there is no 5-hour number. Warnings and swaps, and `ai-connectors usage`, go by the highest live window.
2. **A budget you set.** If a CLI reports no plan limits (for example when it runs on an API key), set `budgetTokens` or `budgetUsd` for that agent and the percentage is measured against your budget for the run. It is labelled as your budget, not your plan.
3. **Nothing.** With neither, it shows tokens used and no percentage, rather than a made-up one.

**Plan or paid key.** ai-connectors is built to run on the subscriptions you already have, so usage is shown as a share of your plan, not as money. Cost is shown only for members on a paid API key:

- **Claude and Codex on your own sign-in** count as a plan. The dollar figure Claude Code prints is an estimate at API prices, which a Pro or Max plan doesn't pay, so it isn't shown for them. If Claude Code's start-up message says it runs on an API key (`apiKeySource` is `ANTHROPIC_API_KEY`, `apiKeyHelper` or a Console login's key), or Codex's rate limits say `plan_type: api`, that agent is shown by cost instead. When Codex names the plan (`plus`, `pro` and so on), the office shows it, like "ChatGPT Plus".
- **Members on a provider** (DeepSeek, Kimi, MiMo, OpenRouter and the like) pay per token, so they show what the run cost them, from the `price` you set. A provider on this computer, like Ollama, costs nothing.
- Before a project's first run, the office still shows each plan's last reading from `usage.json`, since plan limits belong to the account.

What it does with the number:

- Warns once when an agent passes `warnAt`, and again past `swapAt`.
- Past `swapAt`, gives the next step to the other agent if that one has room. This sits in front of the existing swap, which still kicks in when a CLI actually reports a limit.
- Keeps the newest reading per agent in `.ai-connectors/usage.json`, because plan limits belong to your account, not to one run. A new run starts from it, and readings drop out once their window resets.

The readings shown update after each step. The usage brake follows Claude Code's own while it works. `ai-connectors usage`, `status` and the office all show them.

## The AI Office

`ai-connectors office` (or `run --office`) serves a single page on 127.0.0.1 with a 3D low-poly office you can turn and zoom.

![The AI Office: Claude and Codex at their desks with the brain in the middle](docs/office.png)

- **Claude and Codex** sit at their own desks. Whoever is working types, and their screen lights up. A tag over each one shows what they're doing and how much of their usage limit is gone.
- **The baton** is a gold gem that goes to whoever has the work: the person, also when the whole team runs on one AI.
- **The brain** in the middle stands for your Obsidian notes. When a step finishes, a spark flies from that agent's desk into it.
- **The whiteboard** has a sticky note per phase: green when done, yellow for the current one.
- **The desk light** next to each agent turns from green to amber to red as they near their limit.
- **Each tag** names the desk's model when one is set.
- **Helpers** get their own desks when a side has them: the first next to its lead, the second in the front row. Their tags are smaller and show the side's shared usage.
- **Team members** each get a desk, also when the last run was before they joined, and the room grows with the team. Desks are labelled with the member's role and model, such as "leads planning · opus". Two planners working at once both type.
- **Click a desk** (in the room, on its tag, or in the Desks list) to see who sits there: its current step and since when, its job, what it does, its skills, the files it changed, its last steps, what it saved to the brain, and the plan it works from. Escape or × closes it, and "Zoom in on this desk" glides the camera over.
- **When something waits on you**, the desk it's about gets an amber ring, a marker over the chair and a "needs you" tag, and a notice at the top says what it is and where to answer: a plan to approve, plans to pick from, changes to keep or throw away, or kept commits that aren't on GitHub yet. The page's title gets a "(1)" too. The office only reads: you answer in the app (or the CLI). It checks for unpushed commits with git alone, never the network, at most every 15 seconds.
- **Handing work on:** the first planner picks a new task up at the whiteboard. Other planners bring their plans to the one who merges them, the planner walks over to each coder with its part, coders take their work to the reviewers, and a reviewer who found something walks back. A bubble says what it's about, and the walker carries the baton. The walks follow what really happened in the run, also in a replay, and cost no usage. With reduced motion turned on in your system nobody walks, and the baton just changes desks.
- **Walking to the brain:** when someone saves a lesson or a decision, they get up, walk to the brain, drop it in and walk back to their desk. With reduced motion turned on in your system, a spark flies over instead.
- **Replay** (on any run that isn't running) plays the run back one event at a time: who started what, who passed the baton to whom, what each step found, and what went into the brain. Play, pause, step, drag the slider, or go 2x or 4x; "Back to now" returns to the live view.
- **Big teams:** past four extra desks the tags go compact (name and usage only); **Compact desks** in the Office menu switches that either way. The Desks list shows every desk with its state. Zooming follows the pointer.
- **Expand** makes the office fill the window. In the app the chat and the project list step aside until you press Shrink or Escape.
- **Design**, on the toolbar, lets you make the office your own: draw offices on the floor and drag them to any size, any color for walls, floors and desks, ten themes and eight ready-made styles, furniture, and a break room with games where agents wait out a usage limit. [Designing the office](docs/office-design.md) has the whole tour.
- **The side panel** shows where the run stands, every desk, a usage card for each agent, and every hand-off, summary, finding and usage warning.

Drag to move the office, right-drag to turn it, scroll to zoom, and double-click a room to go there. The buttons at the bottom right turn, zoom, show it from above and show everything. The arrow keys and +/- work when the office has focus. The office is drawn on a plain canvas by plain code in `src/office/scene.ts` and `src/office/floorplan.ts`, so it needs no 3D library, no download and no network beyond its own local API. The look was inspired by the 3D office in [O2San Base Install](https://github.com/elronnaranja/O2San-Base-Install); no code or assets were copied from it.

## Status

This is version 0.2. Every change is tested on Windows and Linux, including end-to-end runs of the built CLI against stand-in `claude` and `codex` programs; [CHANGELOG.md](CHANGELOG.md) lists what's new.

What to know:

- The adapters follow each CLI's documented headless output (`claude -p --output-format stream-json --verbose --json-schema`, and `codex exec --json --output-schema` plus Codex's session log for rate limits). They aren't run against the live CLIs in CI, because that would spend real usage; `ai-connectors doctor --live` is how you check them on your own machine. If a CLI's output changes, `test/fixtures` is where to update the samples.
- Usage limits are spotted from the CLIs' error messages, which is best-effort.
- The usage percentages follow the formats documented for Claude Code's Agent SDK and seen in Codex session logs. Neither CLI promises those formats will stay the same, so a reading can go missing after an update; the tracker then shows no percentage rather than a wrong one.
- Codex reports tokens, not dollars, so the office shows tokens for Codex.
- The desktop app's screens and server are tested and the installers are built on every release, but the Electron window itself has not been opened in CI, and the installers are unsigned.

## Roadmap

1. An MCP server (`connectors_handoff`, `connectors_review`) so either agent can call the other from inside its own session.
2. A Claude Code plugin with `/ai-connectors` commands.
3. A Codex adapter on `codex app-server` for streaming progress into the office.
4. Live agent output in the office, as each step streams.
5. A recipe gallery: "second opinion on a PR", "refactor with a reviewer", "write tests first".

## Development

```sh
npm install
npm run build
npm test          # builds, then runs the tests
npm run typecheck
npm run app       # the desktop app (downloads Electron on npm install)
```

Set `ELECTRON_SKIP_BINARY_DOWNLOAD=1` before `npm install` if you only need the CLI and tests.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Contributions are accepted under the Developer Certificate of Origin: sign off your commits with `git commit -s`.

## License

[Apache-2.0](LICENSE)
