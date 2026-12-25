# Designing the AI Office

**Design**, in the office's View menu (with Replay, Compact desks and Reset view), lets you make the office your own.

## Theme and furniture

Pick a theme (Warm wood, Night shift, Mint studio, Sakura, Deep sea), add plants, sofas, bean bags, bookshelves, rugs, an arcade machine, a water cooler or an office cat, and drag any desk or piece to a new spot. Click a piece to turn it (R) or remove it (Delete); arrow keys nudge it. "Keep the furniture the office comes with" turns the built-in decor on or off, and "Start over" goes back to how it came.

## Rooms, corners and size

Under "Rooms and corners" you can add a restroom, a food pantry, a coffee corner, a snack machine, a meeting table and walls to make rooms of your own; agents with nothing to do now and then get up and walk over for a coffee or a snack. "Room size" picks Cozy, Roomy, Big or Huge (12 to 62 desks): a bigger room adds space on the right and at the front, with more desks and windows. The default, "Grows with the team", is Cozy for up to four people, then picks the smallest bigger room that seats everyone, and never shrinks past furniture you put in the new space. The desk of an AI your project doesn't use is left out, so a team of only DeepSeek agents, or no agents yet, has no empty desk.

## Offices

Under "Your offices" the picture follows your company, and every office's people sit at their desks at once, each busy with its own office's latest run while you look at another: each office in `ai-connectors.yaml` is a room, the main office is the room you start with, and every office has one break room. **Add an office** (or **+ Office** in the toolbar) asks for its name, what it does and how it works (work that isn't code, in its own folder, or building code on its own branch), then which way the office grows (on the right, on the left, at the front or at the back) and how big the new room is, from 6 m up to 20 m out from the office, or "Grows to fit" to size it by its desks. It is saved to `ai-connectors.yaml` straight away, so the CLI and the agents see the same offices. Rooms on the right or the left are as deep as the main office; rooms at the front or the back run across the whole office. Each room has a low divider and a doorway, and you can change its side and size later on its card. On an office's card you rename it, say what it does (its sign shows both) and tick who works there: ticking someone moves them into that office, and unticking sends them back to the main office. Removing an office moves its people to the main office. When a room you sized can't hold everyone in it, its card says how many desks it holds, and the agents who don't fit sit in the main office. Rooms you made before offices become offices the first time the app opens the project's office, with the people you put in them. The office you open from the terminal shows the offices but doesn't change them; add them in the app or with `ai-connectors offices add`. Without offices, rooms there stay pictures only, as before. The arrows move a room closer to the main office or further out among the rooms on its side, and furniture you put in a room stays with it. A new project opens with five ready-made offices, all empty: Software, Design, Marketing and social media, Research and Customer support. An empty one says who it needs on its sign, with a button that opens the form for that worker.

## How each room looks

Each room, and the main office, can have its own look: a color for its floor and dividers (the main office's color goes on its walls), a floor (carpet, wood, tiles or stone) and desks (oak, walnut, white or black). "Add to" buttons put a plant, a tall plant, flowers, a carpet, a rug or a spare desk at a free spot in that room, and you can drag it from there.

## The break room

Pick the break room's games: a pickleball court, video games, chess, table tennis, foosball, darts and the arcade machines. A break room that grows to fit makes room for every game you pick (a court too long for a side room is turned to lie across it); at a size you picked, the card names any game that doesn't fit. Agents that reach their 5-hour or weekly limit go and wait there, playing the games first, then on the sofa or at the snacks, with a timer over each one that counts down to when the limit resets. The time comes from what Claude Code or Codex reported; when a tool didn't say, the timer says so instead of guessing. With no break room, an agent at its limit stays at its desk with the same timer.

## Where it's saved

The app saves the design for each project with its own settings, never in the project folder; the office you open from the terminal saves it in that browser. The office opens even before the first run, so you can set it up first.
