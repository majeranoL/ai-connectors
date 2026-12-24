# Changelog

## 0.2.0 (not released yet)

The whole office from the app, on any AI you bring.

### Bring your own AI
- An adapter layer: DeepSeek, Kimi, Xiaomi MiMo, OpenRouter, Ollama or any OpenAI-style API joins the team next to Claude Code and Codex, and a whole office can run on one provider (#1, #2).
- Keys go in the app under Settings, AI keys, and **Run the whole office on DeepSeek** (or Kimi, or MiMo) puts every member on that provider in one press (#3).

- Connect Claude Code and Codex from the app, with no terminal. **Connect** starts the program's own sign-in, which opens the official page in your browser, and each AI shows whether it's connected, on your plan or on a paid key. **Install** shows the maker's own command and runs it after your OK. The app never reads, keeps or shows a sign-in, a link or a code.

### Your team and your offices
- A new project starts with no agents, only the brain. Add named agents with a job, skills and a description, and the app suggests the job your team needs next (#6, #8, #10).
- Offices: several teams in one project, each with its own chat, ticket queue and run slot, working at the same time (#13, #14, #15). The 3D picture draws one room per office (#16), and the chat, tickets, Team page and + Worker each pick an office (#17).
- A first-run guide: pick the AI, paste the key, set up a suggested team and send a first task, with no terminal (#18).
- What you type stays put. Team changes and memory notes you haven't saved are still there after a look at another tab, with **Not saved yet** and **Undo my changes** beside Save, and the app asks before you leave the project. A chat message or half-written ticket stays with its own project instead of following you into the next one. Saving a memory note keeps any lesson the team added while you were typing.
- The first start is one screen: it says which AI is here, and the install steps show only when none is. The guide picks the AI you have and holds back the ones that can't run yet.
- A folder with no git history says so, on the office page and on the plan card: the team changes its files directly there, with no Keep or Throw away step.
- The chat says what really happened (**wrote the plan**, **paused**, **couldn't finish**) instead of "changed it" every time, puts a missing Claude Code sign-in in plain words, and shows the plan or Keep card as soon as the work ends. The push card opens after Keep only when there's somewhere to push, and lines that named a setting now have a button that takes you there.

### Reviewing and shipping
- **Keep working while I'm away**, a switch on the Tickets page that is off each time the app starts: finished tickets wait for you and the next one starts, each from your main code on a branch of its own. It stops at 50% of your 5-hour limit (you can change that), at your warning level of a weekly limit, after two failures in a row, or after 3 tickets when an AI gives no percentage. Nothing is kept, pushed or deployed, not even with shipping without asking on. The computer stays awake only while a ticket is being worked on.
- **Split into tickets**: a big message gets this button beside Send. The project manager writes a list of up to 8 small tickets, and you edit, reorder or drop them before one press puts them on the board. Each ticket is built on the one before it, so you keep them in order. Throwing one away asks first about the ones built on it: throw them away too, or build them again without it. A goal costs more tokens than one ticket, since each ticket has its own checks.
- **Start git** from the app, in a folder that has none: it shows every file the first commit would hold and leaves out what looks like a password, a key, installed packages or a very big file unless you tick it. The app's chats and run records stay out, and the shared memory waits for your tick.
- **Publish to GitHub** from the app: it makes a new project on your account, private unless you choose public, and pushes your branch. It looks through every earlier commit for passwords and keys first, and doesn't offer public when it finds one. You sign in through GitHub's own tool in its own window, and the app never sees that sign-in.
- **Open a pull request** in place of Keep, with the title and text shown first. After you merge it on GitHub, **Get the latest** on the ticket brings your branch up to date when nothing is in the way. The app never merges, closes or comments there.
- **Start a ticket from a GitHub issue**: you pick it, read all of it with the parts GitHub hides, and change it before any AI sees it. Such a ticket always waits for your yes to its plan, never ships by itself and isn't built while you're away.
- A finished ticket says when your branch has newer work than it was tested with, and **Bring them up to date and test again** runs your tests on both together.
- **Comment on a line**: **See what changed** now shows each line with its number. Press **+** on a line, write what's wrong, add as many comments as you like, then send them to the team as one fix on the same ticket. What you haven't sent stays there, also after you close the app.

### Shorter and plainer
- **Light mode**: the app follows your computer, and **Look** in Settings fixes it to light or dark for every project. The 3D office gets a light background with the same furniture.
- **The Team page saves itself** too: a tick or a menu right away, a box when you leave it, with **Undo** for the last change. Removing an agent or turning the team off asks first, and a ready-made team is shown before **Use this team** puts it in place. A ticket that is running keeps the team it started with.
- The top of every tab shows how much of your 5-hour limit is used, when it resets and how old the number is. It is the newest one any of your projects saw. A member on a paid key shows none.
- The office bar shows only what applies: **Push to GitHub** while there are commits to push, **Deploy** once you set a deploy command, and the whole name of the work on screen, with the rest under **Earlier work**.
- Replies, plans and ticket summaries draw lists, headings and links instead of showing their marks. Only web addresses become links, they open in your own browser, and one whose words look like another address shows where it really goes.
- The app opens the way you left it: the same project, the chat as wide as you made it or hidden, the ticks on an approval, the last folder you looked in, and notes you put away stay away. A last project whose folder is gone gives way to one that is still there.
- **Find a ticket** looks in the number, title and text, closed tickets too. **Find a setting** leaves only the parts with your words, and opens Advanced for you.
- **Undo** on a kept ticket, in the chat and in the Done column. A box says what goes, what can't be taken back and which later tickets may need it. Then one new commit reverses that ticket alone. It never pushes or deploys, and changes nothing when newer work clashes or you have uncommitted changes.
- **Settings save themselves**: a tick or a menu right away, a box when you leave it, with **Undo** beside it. A wrong value isn't saved. Keys, your plan, shipping without asking, a deploy command that would then run by itself, test data, which AI works and where the memory is kept still ask first.
- A setting you saved no longer stops Keep in a project where git tracks ai-connectors.yaml, and neither does a change the shared memory made to AGENTS.md alone.
- The approval card opens with one plain sentence on what changed, then the "done when" list, pictures and test results. File names, the branch and the code sit behind **See what changed**. Warnings, failed tests and clashes stay above Keep.
- The chat is as wide as you drag it, and opens wider by itself while something needs you.
- What needs you shows in the chat, as a number on the tab, and as a Windows notice when you're away. A ticket from the board now has a line in the chat too. The office repeats it only at full screen.
- **Who handles it** and **What should happen** sit behind one **Options** button by the message box.
- Answers in the chat come first and in at most three short sentences. Lists, code, warnings, errors and explanations you ask for stay whole. **Reply style** in Settings has caveman as a choice (`chat.replies`), for chat answers only, so commit messages stay in plain words.
- The Team page shows one line per agent: its name, what it does and what runs it. A press opens the rest.
- Each tab says in one line what it's for, help texts are one or two short sentences, and technical words are now everyday ones, like **Project manager mode** for PM mode and **Work steps** for the steps of a full run. The commands and the names in ai-connectors.yaml are the same.
- Settings shows your plan, which AI does the work, the reply style and the ticket pause. Everything else is under Advanced, one closed part per subject.
- New low-usage teams no longer get the caveman skill, since short replies are built in. Saved teams keep theirs.

### The AI Office
- Usage shown as a share of your plan, and cost only for members on a paid key (#4).
- Design the office: room sizes, rooms and corners, a break room where agents wait out a usage limit, rooms on any side, colours, floors, plants and games, with + buttons right on the office (#5, #7, #9, #11).
- Fewer, simpler tabs in the app (#12).
- The office page has one bar less, so the office is bigger: the memory's folder and **Use my Obsidian vault** are on the Memory page. The Design panel folds into five parts, + Office picks a side first and then adds, + Worker opens at the top with Add in sight, and Escape closes what you opened.
- You can read an older conversation while work goes on in another one, and **New chat** stays new after a look at another tab, instead of sending your message to the last conversation.
- Projects and folders work from the keyboard, and the Tickets, Team and Settings pages fit a small window.
- The office always seats your whole team as it is now, also when the last run was before you set the team up, and grows from five people on. A team on one AI spreads over the whole room.
- Workers walk their hand-offs over: the planner picks a ticket up at the whiteboard and brings each coder its part, coders take their work to the reviewers, and a reviewer walks back with what to fix. The baton follows the person, also in a team on one AI.
- The share of your Claude plan shows again with newer Claude Code versions, which report it in a new form.
- The plan share in the office is the newest one any run reported, also when you look at an older run or one that AI had no part in.
- A team you save, like with **Use this team** or a preset, sits down in the office right away instead of a few seconds later.
- Workers move smoothly: they speed up and slow down, turn through a curve at corners and face the way they walk. An agent that runs out of usage walks from its desk to the break room through the doorways, and walks back when the limit resets, instead of jumping there; a whole team at its limit leaves one after another.
- A PM-mode ticket shows its own steps in the office (size, build, tests, QA, with who did each), and members it didn't call read "Not needed for this ticket" instead of Done.
- + Office opens its form in a box of its own over the office, instead of halfway down the design panel, and the design panel no longer scrolls sideways.
- Add this folder takes a path pasted in the folder box, without pressing Enter first.
- The office is the main view. The chat is a panel on the left that you can hide, and its button says how many plans or changes wait for you while it's hidden. The step and your plan share stay in one line above the office, and status, desks, usage and history open in a Details drawer.
- A ticket that waits for your approval opens in a box over the office, with its files, the test result, and where approving pushes and what it deploys. One press approves it, and the Tickets page uses the same box. A file that may hold a password or a key stops the approval until you say to keep it anyway.
- Whoever is working shows one line under their name: what they do now and the tokens the work used so far, like "Building the login page, 120k". It goes away when they stop.
- Settings opens with one choice, Pro, Max or My own, which sets token saving, PM mode's models and its ticket limits together. New projects start on Pro, so token saving is on and `ai-connectors run` takes a small task as a quick ask; projects from before keep their settings.
- Pressing **Pro** or **Max** first shows what it changes in this project, and saves only when you say so. Pro now goes all the way for someone whose only AI is Claude on a Pro plan: only Claude, PM mode in one session on Sonnet with QA on Haiku, light start, limits by price, the low-usage team if there's nobody yet, and no plan to approve before a small chat change.
- A plan press waits until changes under Advanced are saved, so it no longer drops them, and its list names the model of Claude's own that it replaces.
- A line saved as a **Project rule** on the Memory page is a rule again; it was saved as a lesson.
- One way to finish work: **Keep the changes**, with a **Push** and a **Deploy** box beside it, the same for a change from the chat and for a ticket. Both boxes start unticked every time, so keeping never sends anything out by itself. Approving a ticket used to push whenever there was a remote, and to deploy unless you unticked it. Autopilot works as before.
- A change typed in the chat becomes a ticket on the board, one per message, and a question is still just answered. Small changes start right away on their own branch, a big one shows its plan first, and what you type next in the same conversation joins that ticket until you keep it. The session that does the work writes the title and the "Done when" list, so it costs no session more. A change you send while the team is busy waits in To do. Autopilot never ships a ticket from the chat. In Settings, the box for approving plans now means every change; without it, only big changes wait. Work that already waited in the chat finishes the way it started.
- A ticket made in the chat is a live card there: status, tokens, questions, plan, changed files and Keep with its boxes, so you can finish it without leaving the chat. An answer to a question has **Make it a ticket** under it, for when you meant a change. The old plan and Keep cards stay only for work with no ticket.
- A ticket that clashes with your branch keeps waiting, with **Bring them up to date** on it, instead of failing.
- The Tickets page is a board: To do, Building, QA, Needs you and Done. Drag the tickets to do into the order you want them run; critical ones stay on top. + Ticket opens the form, and pressing a card opens the ticket.
- Each name tag in the office sits by its own worker, also in the small office beside the chat, with a thin line to the worker when the tag had to move. The brain's sign sits below the brain, the break room's sign says its name once, the run list is hidden until there is a run, and the "Your team is ready" line goes away when the team changes.

- The Usage card in the office lists what each step used: its model, turns, tokens, what it started with, and how far your 5-hour limit moved. Tokens are also added up by price, since a token read again from Claude's cache costs a twentieth of a new one. The cost of a session that goes on over several steps is no longer counted more than once.

- **Light start**, under Token saving: every Claude Code step starts with only the tools it needs and no MCP servers, which are in every session's first tokens.

- **One session for the whole team**, under Token saving: in PM mode, one Claude session sizes a ticket, plans it and does every member's part itself, so the session's start and the code it reads are paid for once. The office still shows whose part is being done, going by the files. Only QA checks apart, from the change, and can run on Haiku; logins, payments, deleting data and database changes always get that check, on the stronger model. In the chat, a follow-up question goes on in the session that answered the last one, bigger work runs as one such ticket, and commit messages come from the work's own report, for the whole ticket and not only its last fix.
- **Page pictures**: a ticket that changes a page shows it at phone and desktop width before you press Keep. The app opens the pages itself after the tests, sends one that scrolls sideways on a phone back to the builder, and gives QA the pictures and the page's errors. Only in projects where you said yes to Try it, and only when page files changed.
- **The "done when" list is ticked** before you press Keep: each point shows whether it passed, failed, is for you to check or was not checked, and who says so. A point QA fails goes back to the builder first. On a small ticket without QA it says that only the builder says so.
- **Testing in the browser**: QA uses a ticket's app like a person, in a window you don't see, and records each "done when" point as works, broken, unsure or not reached. Broken ones go to the builder and only they are tested again. It runs by itself on PM mode's normal and big tickets that change a page, on Haiku with 60k new tokens at most, and from **Test it** on any finished ticket. QA presses and types only after you confirm under Settings that the project uses test data.
- **A test account** under Settings lets the app sign in for page pictures and tests. Its password is encrypted on your computer and no AI sees it. Until you confirm test data, pictures from behind the login are for you alone.
- **Pictures in the chat** and on the + Ticket form: paste, drag or pick up to 3 a message. The builder looks at them once, they stay out of git, and they are deleted when the ticket closes.
- **One cheap setup**: the low-usage team button, and `team preset software-lean`, do what pressing Pro does, and list the changes first.
- **Skills reach the team**: skills and plugins synced from your Claude account show on the Team page too, also a plugin's skills in folders of their own. A skill too long for the prompt is marked, and the agent is told to read the whole file first when the work fits it.
- **Closer estimates**: the first one counts what a session starts with and several calls a step, and goes by earlier runs with the same settings. The PM's guess is corrected by what this project's finished tickets used. The Team page says when the PM's model builds tickets and answers the chat too.

### Tickets that test, stop and go on where they should
- Tests in a project's folders run. When the top folder has no test script, QA finds each folder's own (like `backend` and `frontend`, each with its own package.json) and runs them all, also after one failed, with a line for each. Each folder's packages are linked into the run's branch for its tests. Before, only the top folder counted and such a project's tests were skipped.
- Your packages are safe from a run: the links to them are in its branch only while the app runs the tests, so an agent's `npm ci` there, or git deleting the folder, can't empty them.
- A project without its packages says its tests can't run, instead of borrowing the test tools of the app itself and failing.
- The app looks for a project's packages before any AI starts on a ticket, which costs no tokens. When the folders with tests miss some, the ticket says so and stops at **Needs packages**, with the exact commands, the folders and an **Install** button. Nothing installs until you press it, and only what you were shown runs. After that, every ticket that waited starts by itself. **Start without them** goes ahead anyway.
- Only what the team can fix holds up its work. What no agent can check, like a real sign-in with your own account, a payment or an email that has to arrive, goes on a list with boxes to tick, and the ticket moves to **Needs your approval** with it. Tests that couldn't run on this computer are on that list too. A failing test, build or type check never is: it goes back to the team, also when a reviewer passed it on to you. A ticket with such a list never ships on autopilot. This adds no AI steps.
- **Try again** on a failed ticket goes on in the work and the plan it has, usually one fix and one check, instead of paying for the same plan and build again. When its work was finished already and only keeping it failed, nothing runs again. A change you type in the chat for a failed ticket joins that work too. **Start over** is a button of its own: it asks first, says it uses tokens again, and leaves the earlier work on its branch. Both are the same in the chat and on the Tickets page.
- A run that waits out a usage limit goes on by itself only while its ticket is open and has no newer run. Before, an old run could start again next to the new one, or after you closed the ticket, and use tokens on work nobody asked for.
- A closed ticket says when work from one of its runs is still saved: how many files, on which branch and in which folder. So does a ticket you started over. Finished work can still be kept or thrown away in the chat, and it no longer holds up the next ticket. Such a closed ticket stays in sight in the Done column.
- **Try it**, beside Keep: a finished ticket's version of your app starts and opens in your browser before you keep it, also a backend and a frontend side by side. The ticket's copy borrows your .env files and packages while it runs and gives them back when it stops. The first time in a project it asks for your OK, because an AI's code then runs with your keys and your database. It uses no tokens.
- A ticket shows how much of your 5-hour limit it used while it works: "3% of its 5% used", or "3% of your 5-hour limit used" with the usage brake off.
- QA's app check waits until the app it started is really gone, and starts two commands with `&` between them side by side on Windows too.
- Plainer words on the screens: "Waiting for their turn", "Got the work from", "All steps done", "Send to GitHub (main)", "Your project folder is in use" and "the ticket's copy", instead of batons, phases, remotes, checkouts and branches. Settings files and saved runs keep their names.
- The usage brake: a ticket stops and asks you once your 5-hour Claude limit has moved 5% since it started. Its work is saved, **Go on** gives it 5% more and picks up the same session, and **Stop here** ends the ticket and says where the work is. It's on with **Pro**, also in projects that were on Pro already, off with **Max**, and the number is a setting under Advanced. It covers tickets only and uses no tokens.
- A Claude Code session that was stopped halfway, by you, a token limit or the usage brake, is picked up where it was instead of starting the ticket's reading over.

### PM mode
- A ticket's token limits can count tokens by price (`pm.countBy: cost`), so one read again from Claude's cache counts a twentieth of a new one.
- Tickets can run in PM mode: one PM sizes each ticket (small, normal or big) and calls the devs, QA, designer and DevOps as Claude Code subagents only when it needs them, each with its own model and only its job's tools. The app counts the ticket's tokens live and holds the rules: token limits per size, QA on normal and big tickets (and on logins, payments, deleting data and database changes), at most two devs at once, one more try after a failure, and a go-ahead from you on big tickets. Every rule is a setting.
- In PM mode the PM builds normal tickets itself, in the session where it already read the code, and only QA starts a second session; QA has to check again after any change the PM makes. `pm.pmBuildsNormal: false` has one dev build them as before.
- Every PM-mode session is asked for short replies and the smallest change that meets the ticket, two lines taken from the caveman and Ponytail skills without loading either.
- In PM mode, the skills you tick for a member on the Team page are loaded into that member's subagent by Claude Code, plugin skills included, and the Team page shows about how many tokens each skill adds.
- In PM mode, QA checks the change from its `git diff` and opens a file only when the diff isn't enough, and leaves the tests to the app, which runs them on the branch for no tokens once the PM finishes. The PM hands QA the acceptance criteria and a few lines, not code. `pm.qaDiffOnly: false` goes back to QA reading files and running the tests itself.
- In PM mode, QA can be on any AI, like Codex or a plain API key, for a check by a different AI. It checks the finished change in its own step after the app's tests, and what it finds goes back to the PM for the fix rounds you allow.
- In PM mode, devs, a designer and DevOps can be on another AI than the PM, like Codex or Claude Code on another provider. The PM hands them jobs, the app runs each in its own step on the ticket's branch, and the PM goes on with their reports.
- The PM itself can run on Codex. It builds small and normal tickets itself and hands every other job off, since Codex has no subagents for it, and QA checks the finished change in its own session. Settings and the Team page say so when no dev is on the PM's AI, and how to give the devs the normal tickets.
- A note you add when you let a waiting ticket go on always reaches the team, together with what QA found, the failed tests or the workers' reports.
- When a ticket reaches its token limit right after a handed-off job, the PM still gets the reports, so finished jobs aren't handed out again.
- A worker on Claude Code that the PM handed a job to stops at the ticket's token limit while it works, and goes on in its own session after your go-ahead. One on Codex is still counted only after its job.
- Workers on other AIs hear their own name and who gave them the job, and the lessons the worker before them saved. The PM hears their decisions and lessons.
- A key that a worker on another AI is missing is asked for right after the ticket is sized, before anyone builds.
- A pause at a usage limit names the AI that hit it, instead of saying that every agent did, and Claude Code's "You've hit your session limit" counts as one.
- A Codex session's tokens count once when it goes on. Codex gives the whole session's total each time, which was added up again on every step.
- The PM runs on Sonnet by default, like the rest of the team, so a ticket uses less of a Pro plan. Set `pm.pmModel: opus` (or a model on the Team page) for a stronger PM.
- A member can run on a provider's plain API, text only, from the Team page and + Worker (like DeepSeek API: plans, reviews and answers), with no editing of ai-connectors.yaml.

### Steadier and safer
- With token saving on, a chat message goes to the member the chat says it went to, `@name` included. It could go to another member whose job fit its words better.
- Runs ride out a dropped connection, a busy server or a CLI that falls over, with two more tries before they pause. Closing the app pauses running tasks and ends the agents' programs. A pause for usage limits says when they reset, and the app picks the task back up then. The office uses next to no CPU while it's quiet or out of sight (#19).
- A safety check before Keep names files that look like they hold a password or key, key-looking lines, huge files and node_modules. The app keeps a problem log with **Copy a problem report**, encrypts saved keys with the system's key store, and the command line's office page only answers to this computer (#20).
- The key check reads all of a change, also after a very long lock file and in files whose names have an ñ, an accent or a space. Keep goes through in a project with commit hooks, names your own file when one is in the way, says so when a ticket's copy is gone, and never commits the conflict marks of a **Bring them up to date** that a crash cut off.
- The shared memory isn't sent twice to Claude Code and Codex, and when it grows past its budget the oldest notes are left out first (#21).
- Changes that clash with your branch can be brought up to date in one press, and offices are told what the others are changing (#22).
- The app says when a newer version is out (once a day, one request to GitHub's public releases page; `AI_CONNECTORS_NO_UPDATE_CHECK=1` turns it off).
- A ticket that waits for your approval shows what it would keep before you press Approve and ship: the changed files, the test result and the diff, as the chat's Keep card does. The + and - counts on both cards no longer break onto their own lines.
- A ticket that waits out a usage limit stays in line with one note saying whose limit resets when, and goes on by itself; it no longer shows as failed and paused at once.
- Tickets say what's wrong before they run: the Team page and the PM mode switch say when PM mode can't run a team's tickets, and an office with nobody to plan asks for a project manager, also in + Worker.
- An answer that comes back unreadable is said in plain words, with what usually fixes it, and a worker on another AI passes its next step on to the PM with its report.
- With token saving on, each step of a full run uses its own member's model, like Sonnet for the build and Haiku for QA, instead of the planner's, and QA checks in a session of its own.

## 0.1.0 (2026-12-17)

The first release: Claude plans, Codex builds, each reviews the other, with the baton, the brain in Obsidian, the AI Office, the desktop app and installers for Windows, macOS and Linux.
