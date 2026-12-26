# Designing the AI Office

**Design**, in the **Office menu**, lets you make the office your own. It takes the whole window: the chat and the project list step aside, one bar on top has **+ Office**, Undo, Redo, **Arrange for me** and **Done**, and the settings are on the right. It shows the office from above, and everything you do is saved as you go. **Done** or Escape brings the usual screen back as it was; if you picked or drew something, the first Escape only lets go of that. Work goes on meanwhile, and the bar says when something needs you, with **Show** to open it. **Undo** and **Redo** (Ctrl+Z, Ctrl+Shift+Z) take back shapes, colors and furniture.

## Looking around

Drag to move the office, drag with the right button (or hold Shift) to turn it, and scroll to zoom at the pointer. Double-click a room, or click its sign, to go there. The buttons at the bottom right show everything and zoom out and in. The ones that turn it and show it from above are in the **Office menu**, and stand beside the zoom while you design. An office with nobody in it shows only its name: point at it to add a worker. With the office in focus, the arrow keys move it, Shift and the arrow keys turn it, + and - zoom, and 0 shows everything.

## Drawing and shaping offices

Press **+ Office**, in the **Office menu** or in Design. The floor takes the whole window: drag on it, type a name and press Enter, and you are back where you started. The size and the number of desks show while you drag, and the edges snap to half metres and to the rooms beside them. **Place it for me** finds a free spot instead. An office is at least 4 by 4 m, a room is at most 40 m across, and the whole floor 80 m. There can be 8 rooms.

In Design, click a room, then drag its edges or corners to resize it, or its floor to move it. Rooms in the way move over. The main office stays at the back left, so you drag its right and front edges. You can also type a width and a depth, or move the picked room with the arrow keys. A gap between rooms becomes a hallway, and every room gets its own doorways. **Arrange for me** puts all rooms together in one block. A room grows by itself when more people work there than it holds.

An office you made before rooms could be drawn stays as it is until you first change a shape.

## Colors and themes

With no room picked, Design is about the whole office: ten themes, and any color for the walls, the floor and the desks. Pick a room and the same choices are for that room alone. Eight ready-made styles (Studio, Library, Garden, Neon, Beach, Diner, Loft, Plain) set the colors and the floor type in one click, and **Reset** goes back to the theme. The floors are carpet, wood, tiles, stone, parquet, checker, concrete and grass.

## Furniture and corners

Add plants, sofas, bean bags, bookshelves, rugs, an arcade machine, a water cooler or an office cat, and drag any desk or piece to a new spot. Click a piece to turn it (R) or remove it (Delete); arrow keys nudge it. There are also corners: a restroom, a food pantry, a coffee corner, a snack machine, a meeting table and loose walls. Agents with nothing to do now and then get up and walk over for a coffee or a snack. "Add to" buttons on a room's card put a piece at a free spot in that room, and it moves with the room. "Keep the furniture the office comes with" turns the built-in decor on or off, and "Start over" goes back to how the office came.

The desk of an AI your project doesn't use is left out, so a team of only DeepSeek agents, or no agents yet, has no empty desk.

## Offices

The picture follows your company, and every office's people sit at their desks at once, each busy with its own office's latest run while you look at another: each office in `ai-connectors.yaml` is a room, the main office is the room you start with, and every office has one break room. **+ Office** asks where the new office goes and its name. What it does and how it works (work that isn't code, in its own folder, or building code on its own branch) are there to open. It is saved to `ai-connectors.yaml` straight away, so the CLI and the agents see the same offices. Pick an office in Design to rename it, say what it does (its sign shows both) and tick who works there: ticking someone moves them into that office, and unticking sends them back to the main office. Removing an office moves its people to the main office. Its card says how many desks it holds. Rooms you made before offices become offices the first time the app opens the project's office, with the people you put in them. The office you open from the terminal shows the offices but doesn't change them; add them in the app or with `ai-connectors offices add`. Without offices, rooms there stay pictures only, as before. A new project opens with five ready-made offices, all empty: Software, Design, Marketing and social media, Research and Customer support. An empty one says who it needs on its sign, with a button that opens the form for that worker.

## The break room

Pick the break room's games: a pickleball court, video games, chess, table tennis, foosball, darts and the arcade machines. The card names any game that doesn't fit at the room's size. Agents that reach their 5-hour or weekly limit go and wait there, playing the games first, then on the sofa or at the snacks, with a timer over each one that counts down to when the limit resets. The time comes from what Claude Code or Codex reported; when a tool didn't say, the timer says so instead of guessing. With no break room, an agent at its limit stays at its desk with the same timer.

## Where it's saved

The app saves the design for each project with its own settings, never in the project folder; the office you open from the terminal saves it in that browser. The office opens even before the first run, so you can set it up first.
