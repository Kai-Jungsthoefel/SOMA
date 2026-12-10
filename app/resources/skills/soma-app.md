---
title: Using the app
name: Using the SOMA app
summary: The user guide of SOMA with numbered screenshots: window, viewer, tools, panels, history, export and settings. The agent reads it to answer questions about the app.
order: 9
category: Way of working
default: on-demand
when: the user asks how to do something in the SOMA app, cannot find a button or panel, or asks what a part of the window does
topics: The window; Start page; Tutorial; The agent; SOMA AI; Viewer; Tools; Mark up; Sidebar; Files and code; Saving and history; Export; Settings; When something goes wrong
---
# Using SOMA

<!-- agent -->
> **For the agent:** this is the user guide that the app also shows under "Help". Use it to answer questions about the
> app. The screenshots are in `.soma/help/` (for example `.soma/help/window.png`). Open one when you need to see where
> something is. The numbers in a picture match the numbered list below it. Name buttons exactly as written here, say
> where they are, and keep answers short. Only describe what this guide says. If it does not cover a question, say so
> instead of guessing. All keyboard shortcuts are listed in the app under Settings, Shortcuts.
<!-- /agent -->

SOMA is a 3D modeling app where an AI agent writes the model for you. You describe what you want to the agent, either
SOMA AI, the agent built into SOMA, or an agent of your own in a terminal. The agent writes CadQuery code, and SOMA
builds it and shows it in 3D. You check the result, point at things, and ask for changes.

## The window

![The main window](../help/window.png)

1. **Model menu**: new model, new from CadQuery script, open, recent models, save, make a copy, rename or move. Next to it: whether the model is saved. What a copy is and what Rename or move does: see Saving and history.
2. **Build status**: "Built" when the model is up to date, "Build failed" if the code has an error. Click for details. With "Auto on" the model is rebuilt whenever the code changes.
3. **Columns**: show or hide the sidebar, the code and the agent (Ctrl 1, Ctrl 2, Ctrl 3).
4. **Import**: add files such as STEP or FreeCAD models, images or sketches to `inputs/`, where the agent can use them. Dragging files or folders into the window does the same. A `.soma` file can become a component instead (see Components). The folder icon left of it opens the workspace directory (`model.py`, `inputs/`, `exports/`) in the file manager.
5. **Export**: write parts as STL, STEP and other formats.
6. **Save**: saves the model as a .soma file and adds a version to the history (Ctrl S).
7. **Sidebar**: parameters, files, analysis, animation, skills, help and settings.
8. **Structure tree**: the parts of the model. Click the arrow to expand it.
9. **Tools**: measure, section, explode and mark up.
10. **View cube**: click a side, edge or corner to look from there.
11. **History**: every saved version. Click a dot to look at it.
12. **Agent**: where you talk to the agent, SOMA AI or an agent in a terminal.

The logo at the top left opens the start page.

In a narrow window, such as a phone, SOMA shows one view at a time instead of the columns. The tab bar at the bottom switches between **Model** (the viewer), **Agent**, **Parameters** and **More** (files, code, analyses, animations, drawings, skills, Help and Settings in a row at the top). Opening a file shows the code, "Send to agent" shows the agent. A dot on **Agent** means SOMA AI is working or waits for an answer. The column buttons and Import are hidden there. Widening the window brings back the columns as they were.

## Start page

![The start page](../help/start.png)

1. **New model**: starts from a small example (a box with a lid) and opens a terminal in the model folder (Ctrl N). A loading screen shows the steps for the few seconds until the new model is loaded. The arrow next to it also offers **From CadQuery script**, which starts from an existing CadQuery script instead (see "CadQuery scripts"), and **Open folder**, which uses SOMA in a folder of yours (see "Your own folder").
2. **Open**: opens a .soma or ZIP file (Ctrl O).
3. **Tutorial**: **Watch video** opens the video tutorial on YouTube in your browser (7 min, from installing to export). **Start tutorial** is a short guided tour of the app with an example model, no agent needed. The cross hides the card.
4. **Recent**: models you worked on, the newest first. The field above filters them by name. "Open" marks the model that is open right now, "never saved" one that was never saved as a .soma file. The folder icon on a card opens its workspace directory in the file manager. The bin on a card removes the model from this computer, a saved .soma file stays.
5. **Agents**: the agents for a terminal that SOMA found. Any other agent that runs in a terminal works too. You install them yourself. SOMA AI comes with SOMA and needs no installation (see "SOMA AI").
6. **Help**: this guide (F1).
7. **Settings**: general, viewer, SOMA AI, skills, shortcuts, storage and version.
8. **Back to the model**: returns to the open model, it shows the model's name (Esc).

As long as there is no model on this computer, two large cards for a new and an opened model take the place of Recent.

When a newer version of SOMA is available on GitHub, a small orange label appears next to the version number at the top
left. Clicking it opens the download page in your browser; SOMA downloads and installs nothing by itself. If the check
fails, a grey label says so. Settings > General > **Check for new versions** turns the check off.

**Start tutorial** opens a new example model called "Tutorial" and walks you through the window in twelve steps: SOMA AI
and how it works, your own agent instead, the code (you never have to touch it), clicking a part, measuring, marking up,
parameters, history, saving and export, and help. An orange
frame shows where to look, and you can try everything right away. Back, Skip and Next move through the steps, Esc ends
the tour. To see it again, click **Start tutorial** at the top of Help. **Watch video** next to it opens the
[video tutorial](https://www.youtube.com/watch?v=9NlayaSF0Gc) on YouTube. If you leave the example model unchanged, it
disappears like any new model you did not change.

## The agent

![Tabs of the agent area](../help/agent.png)

1. **Tabs**: SOMA AI and each agent or terminal, all working in the model folder. Which tabs open with a model is set in Settings > General (see "Settings").
2. **New tab**: opens the menu below.
3. **SOMA AI**: brings back the tab of SOMA AI, the agent built into SOMA (see "SOMA AI").
4. **Start agent**: starts one of the agents found on this computer in a terminal.
5. **Empty terminal**: a plain command line, for example for `soma build`.
6. **Copy path for agent app**: copies the model folder. Open it in an agent app such as Claude Desktop or the Codex
   app, and SOMA shows its changes like those of an agent in a tab.

Type your wishes into the agent and press Enter. Everything with **Send to agent** (a part, a measurement, an error,
a drawing) puts a short note into the input of the agent in front and copies it to the clipboard. Add your own words,
then press Enter. You can also drag a file from Files into a terminal to name it.

An agent in a terminal works with your user rights. Its permissions and safety settings are part of the agent, not
of SOMA. For SOMA AI, see "What SOMA AI may do".

### Agent apps

A desktop agent app that works on a local folder and can run commands, such as the Codex app or Claude Code in Claude
Desktop, works instead of an agent in a tab:

1. Keep the model open in SOMA.
2. Choose **Copy path for agent app** in the menu of the **+** above the terminal. For a model opened with **Open
   folder**, the path is that folder itself.
3. Open the path as the project folder in the agent app.

**Send to agent** also copies its note to the clipboard: paste it into the agent app. A markup note names its picture in `.soma/feedback/`,
the agent opens it itself. A plain chat without access to files and commands cannot work on the model.

### External agents

An agent outside SOMA (Claude Code, Codex, Cursor and others that speak MCP) can also drive SOMA itself, through
SOMA's MCP server. Connect it once: Settings > General > **External agents** shows the command for Claude Code and
Codex and the JSON for other agent apps, each with a copy button. The agent then has tools to:

- create a new model or open a `.soma` file or folder (it starts SOMA if needed),
- build the model and look at it, as a rendered picture or as a picture of the SOMA window,
- run the other `soma` commands (export, analysis, drawings, animations, videos) and install extra Python packages
  for the model,
- save the model as a `.soma` file and open its window to show you.

The agent works without a visible window until it shows you the result. The window comes up earlier when SOMA has to
ask you something (where to save, for example) or when you open the same model yourself. A window without visible
work that the agent leaves alone for 15 minutes closes by itself; the model stays under Recent on the start page.

It never takes over a window with another model. A note in the window says when an external agent is at work. The
switch **Allow external agents** turns this off; it is on unless you change it. Agents without MCP and scripts get the
same as commands: `soma app status`, `soma app new`, `soma app open`, `soma app show`, `soma app save`,
`soma app screenshot` and `soma app install`.

The agent in SOMA's own terminal does not use these tools, even when the MCP server is set up for all folders: it works
in its window with the `soma` commands as before.

## SOMA AI

SOMA AI is the agent built into SOMA, for everyone who does not use a coding agent yet. You talk to it in a chat, and
it shows what it does in plain words instead of code.

The first time, its tab asks for a sign-in. **Sign in with ChatGPT** uses your ChatGPT Plus or Pro plan and opens your
browser. **Sign in with GitHub Copilot** uses your GitHub Copilot plan and the models it includes: SOMA opens GitHub's
page and shows a code, type it there and allow access. After signing in, SOMA turns on the Copilot models your plan
offers but that are still off in your GitHub settings. Or paste an **API key** from Anthropic (Claude), OpenAI, Google
Gemini, OpenRouter or OpenCode (Zen or Go), billed per use by the provider. **How do I get a key?** opens the page of
the provider. The sign-in stays on this computer. For the best results we recommend Opus 5.5 (Claude, with an API key)
or GPT-6.2 Astra (with ChatGPT), with High effort or more. The model list also brings models that came out after your
version of SOMA (it loads the newest list from pi.dev, the maker of the agent behind SOMA AI). Before the first
message, a note names the risks, **Got it** starts the chat.

![SOMA AI](../help/chat.png)

1. **Earlier conversations**: the conversations with SOMA AI in this model, the newest first, with a search. Click one to continue it.
2. **New conversation**: starts from zero. The earlier one stays in the list.
3. **Sign-in**: sign out, or use another sign-in.
4. **Steps**: what SOMA AI did, in plain words. Steps of the same kind become one row with a count. **Details** shows the command, **Show changes** the change in a file.
5. **Questions**: when SOMA AI needs your decision, it asks all its questions at once. Click an answer or write your own, then **Send answers**. A single question with answers to pick goes with one click. **Skip** lets SOMA AI decide.
6. **Working**: shows that SOMA AI is working and for how long. Esc in the input stops it. At the end of its answer, "Worked for" says how long it took.
7. **Add a picture**: a photo or a sketch with measurements. Pasting or dropping a picture into the chat works too. The **microphone** next to it is voice input (see "Voice input").
8. **Model**: the AI model SOMA AI thinks with. The recommended models come first, the field at the top searches. The choice also applies to new conversations, like in Settings > SOMA AI.
9. **Effort**: how long SOMA AI thinks before it acts, from Low to Max (the levels the model offers). More effort gives better models but is slower and uses more of your plan or credit. We recommend High or more. The choice also applies to new conversations, like in Settings > SOMA AI. A model that does not think has no effort button.
10. **Send and stop**: sends your message (Enter). While SOMA AI works and the input is empty, it stops SOMA AI.

While SOMA AI works you can already type: it reads your message after the current step. **Send to agent** puts a
part, a measurement or a markup into its input. A build that fails while it works is normal, it fixes the code
itself. A dot on the tab shows its state: grey not set up, green ready, orange working, yellow waiting for you. When
SOMA AI starts working or asks something while the agent area is collapsed, the area opens.

### Voice input

The microphone next to **Add a picture** lets you speak to SOMA AI instead of typing. The first click asks which
language you speak and downloads the speech model once (487 MB, 25 European languages). After that: click the
microphone, speak, click it again. The text lands in the input where the cursor is and is not sent, so you can read and
correct it first. Esc in the input drops a recording. Recognition runs on this computer, nothing you say leaves it.
Technical words that sound alike may come out wrong (for example "Phase" for "Fase"), SOMA AI usually understands
them anyway. Settings > SOMA AI shows the model and removes it. If the microphone does not work, check the privacy
settings of your system (Windows: Settings > Privacy & security > Microphone; macOS: System Settings > Privacy &
Security > Microphone). Voice input needs macOS 14 or newer on a Mac; before the download SOMA checks that it runs on
the computer and says so if not.

### What SOMA AI may do

SOMA AI works in the model's folder with your permissions on this computer. There it reads, writes and runs commands
without asking, and every step is saved in the History. It asks you first, in plain words, before it works with files
outside the model, opens a website, downloads something or installs software: **Allow**, **Allow until I close the model**
(for a website: **Allow this site …**, for a parts library: **Allow this library …**) or **Don't allow**. It never goes
back in the History and never reads sign-ins or keys. SOMA stops commands that are known to be dangerous, but it cannot
catch everything: only give it files from sources you trust. What you type and the files it reads go to the provider
you signed in with.

Settings > SOMA AI shows the sign-ins, the model and its effort, voice input, what the conversation of the open model
used (tokens, and the cost with an API key), whether it asks before opening websites, and the note about the risks again.

SOMA AI can look things up on the internet, for example a part to buy with its STEP model. It searches with the
search of your provider (ChatGPT, OpenAI, Anthropic and Google Gemini have one; with an API key the provider may charge
for each search) and reads web pages and downloads files into the model folder, usually `inputs/`. Before it opens a
website it asks you; to stop these questions, switch off **Ask before opening websites** in Settings > SOMA AI
(it then opens websites and parts libraries right away, copying outside the model and installing software still ask). Shops that need a sign-in, refuse programs or only work in a browser it cannot read: then it gives
you the link, and you download the file yourself and drag it into SOMA. Free CAD models of common parts (bearings, motors,
profiles, Adafruit boards) it can take from open libraries; it notes where they came from and their license in
`NOTES.md`.

## Viewer

![The viewer with a selected part](../help/viewer.png)

1. **Structure tree**: click a name to select the part. The search finds parts by name.
2. **Hide and transparent**: the eye hides a part, the half circle makes it transparent. Drag across several eyes to hide many at once.
3. **Selection card**: the selected part with its face and the line in the code. "Code" jumps there, "Export" saves only this part.
4. **Send to agent**: tells the agent which part and face you mean.
5. **View cube**: click to look from a side, drag to rotate.
6. **Fit, default view, axes, display**: fit the model into the view, back to the default view, origin and axes on and off (red X, green Y, blue Z, like on the view cube), and the display menu (edges, wireframe, transparent, origin and axes, front, top and other views).

Mouse (default): left drag rotates, right drag pans, the wheel zooms to the mouse position. A double-click sets the
pivot. You can switch to the mouse buttons of SolidWorks, Fusion 360, Onshape and others in Settings, Viewer.

When the model rebuilds, the camera stays where you put it. It fits the model again by itself (in the same direction)
only when the change takes the model out of the picture, or when the model becomes much larger or smaller.

Click selects a part, Ctrl+click adds more. Right-click a part for isolate, hide, transparent, zoom, code and agent.
Keys: H hides, Shift H shows all, I isolates, T makes transparent, Esc clears the selection.

## Components

A component is another SOMA model inside this one, for example a drawer you designed on its own, used three times in a
workbench. Click **Import** (or drag the `.soma` file or a model folder into the window) and choose:

- **Linked**: stays connected to the original. When the original is saved with changes, the structure tree says
  "the original has changed" with an **Update** button, and the component gets a yellow mark.
- **Copy**: independent of the original. You or the agent can change it in this model.
- **Add file to inputs/**: just the file, as before.

SOMA copies the model into `components/` and, when the model's script uses `add_part`, adds it at the end. Ask the
agent to place it, to use it several times or to change its parameters ("three drawers, 120 mm high, stacked under the
top"). A model meant to be used as a component can name the points where it attaches ("anchors"), so the agent can put
it in place by name, for example the back of a drawer onto a slot of a cabinet.

In the structure tree a chain marks a linked component, a copy symbol a copy. Right-click the group, or a part of the
component in the viewer, for Update, Open the original, Unlink (make it an independent copy) and its files.
**Open the original** opens it in a second SOMA window, this one stays as it is: change the original there and click
Save, and back here the structure tree offers the update. A model can be open in one window at a time.

If the original was moved or the model is on another computer, the component keeps working with its copy, and the menu
has **Find the original …** to connect it again. A component that was changed in this model is only updated after
asking; the replaced copy is kept in `.soma/component-backups/`.

## Tools

![Tools above the viewer, here with a section](../help/tools.png)

1. **Measure**: click a face or edge for its size, a second one for distance and angle. The values are exact.
2. **Section**: cuts the model open along X, Y, Z or parallel to a face. Move the plane with the slider or type a value, also a calculation (`20 - 2.5`) or a length with its unit (`1.5 in`).
3. **Explode**: pulls the parts apart. Plays the disassembly step by step and can send the order to the agent. Reference parts stay in place: they are the surroundings the parts come out of.
4. **Mark up**: draw on a picture of the view for the agent (see below).
5. **Tool card**: settings of the active tool. The × closes the tool. None of the tools change the model.

## Mark up

![Marking up the view](../help/markup.png)

1. **Drawing tools**: select, pen, line, arrow, rectangle, circle and text.
2. **Color**: color of the next shape, or of the selected one.
3. **Undo and delete**: Ctrl Z undoes, Del deletes the selected shape.
4. **Grid and blank canvas**: a grid to draw straight, or an empty sheet for a sketch instead of the model.
5. **Cancel**: discards the drawing (Esc).
6. **Send to agent**: saves the picture in the model and passes it to the agent. Then write what you want, for example "make this hole bigger".

Mark up is the quickest way to show the agent what you mean: draw an arrow, write a dimension, circle a spot.

## Sidebar

![The sidebar](../help/sidebar.png)

1. **Parameters**: values of the model you can change yourself, such as sizes, counts or angles. The model rebuilds right away. The agent decides which values appear here and in which unit, for example an inch pipe in a metric model. A field also takes a calculation such as `20 - 2.5` or a length in another unit such as `1.5 in` in a mm field, SOMA converts it. Mixed inch numbers work too: `1-1/2` in an inch field, `1-1/2 in` in a mm field. The arrow next to a changed value brings back the agent's value.
2. **Files**: all files of the model. Click one to open it next to it.
3. **Analysis**: results the agent calculated, such as strength (FEM), wall thickness, overhang or clearance. Click one to see it in color on the model, with its report. A `.soma` file keeps the analyses without their colored results (they are large): after opening one on another computer, the list shows them with their values as saved, and "Compute" calculates one again for the model as it is now.
4. **Animation**: motion the agent made, for example an assembly sequence. Click one to play it in the viewer, "Make video" writes an MP4. Below are the videos of the model, sorted by folder; click a folder to collapse it (SOMA remembers this per model). Right-click a video to play, rename or delete it, show it in the file tree or in Explorer.
5. **Drawings**: all technical drawings of the model in one view, next to the viewer (no sidebar). See "Drawings" below.
6. **Skills**: rule sets for the agent, such as 3D printing, CNC or tolerances. Off, On demand (the agent reads them when the topic comes up) or Always. Each one switched on is a copy in the model (`.soma/skills/`). When SOMA brings a newer version (after an update, or after you edited the skill in Settings), opening the model updates the copy, the old one goes into the backup. A copy that was changed in the model stays as it is: "Take over current version" in its card replaces it.
7. **Help**: this guide (F1).
8. **Settings**: see below.

For FEM, **Static shape** plays or pauses a four-second cycle between the undeformed shape and the selected deformation scale. With deformation Off, playback uses the suggested scale. Colors, probe values and the report always describe the solved load case. This illustrates a static solution; it does not calculate motion over time. Choosing a deformation scale stops playback at that scale.

When the canvas is narrow, the analysis bar uses dropdowns for the result quantity and deformation scale, and icon buttons for playback and the load case. The controls flow into rows as needed. The **Close the analysis** button stays visible at the right end of the bar.

A dot on Analysis, Animation or Drawings means the agent made something new you have not looked at yet.

## Drawings

Ask the agent for a technical drawing ("Make a drawing of the bracket with all dimensions"). It writes `drawings/*.py` and builds the sheets with `soma drawing build`. "Drawings" on the left shows all sheets one after another in the code column; click it again to close the column.

- Above each sheet: size, scale, number of views and dimensions, "older than the code" when the model changed since, and the warnings of the check (click to list them, click a warning to open its line). The buttons open the drawing's code or the DXF, build the sheet again or send it to the agent.
- Point at a view or a dimension on the sheet to highlight it. Click it to see it on the model: a view turns the camera to its direction, a section sets the section tool to the same plane, a detail zooms in, a dimension shows its points and value. The card below has "Code" and "Send to agent". Escape clears it.
- The bar of the viewer switches between all pages and single pages, shows page previews on the left and fits the page width or the whole page. Select text and click "Quote to agent" to send it with its page.
- "Export" at the top saves all sheets as one PDF, or each sheet as PDF, DXF or both into a folder. The export button above a sheet saves just that sheet.
- Drawings in inches: ask for one ("an inch drawing on ANSI B"). The agent then dimensions in inches the US way (`.250`, `1.500`, tolerances like `±.005`) on ANSI sizes A to E, and the title block says DIMENSIONS IN INCHES. A clicked dimension shows its value in the drawing's units.
- A note "has not been built yet" names drawing files without sheets here, for example in a model saved with an older SOMA. "Build" builds them.

## Files and code

![Files and the code editor](../help/code.png)

1. **Search**: shows only files whose name contains the text, with their folders opened. With a "/" in the text it searches the whole path. Escape clears it.
2. **File tree**: the model's files. Folders start collapsed, click one to open it; the folder of a file you open in the editor opens by itself. The folder icon at the top opens the workspace directory in the file manager. Right-click for new, rename, show in Explorer and delete. "Managed by the app" holds files SOMA writes itself.
3. **Drop zone**: drop STEP files, images or sketches here. They go to `inputs/`, where the agent can use them.
4. **Open files**: one tab per open file.
5. **Linked to selection**: when on, clicking a part in the viewer jumps to its code.
6. **Editor**: you can edit the code yourself. Ctrl S saves the file and builds. If the agent changes the same file, SOMA asks before anything is overwritten.

Markdown files (such as `NOTES.md`) open as a document, PDF and DXF files open as a drawing.

Click a video (MP4, WebM) to play it over the viewer. The bar below it steps frame by frame (arrow keys), mutes (M) and sets the
volume, "Mark up" draws on the current frame, "Time to agent" passes the file with the time, and "…" opens the file actions
(show in file tree or Explorer, rename, delete).

Click a STEP file (`.step`, `.stp`) to look at it in the viewer. A banner names the file. Measure, Section, Explode and the
structure tree work as usual, but the parts have no link to code, and Animation and Analysis stay off. Builds of your model
wait until you click **Back to model**. When the file changes on disk, the viewer loads it again. Large files can take a
while the first time, after that they open from the preview cache.

FreeCAD files (`.FCStd`) open the same way and can be measured, FreeCAD is not needed. The viewer shows the objects that are
visible in FreeCAD, with their names and colors, App::Part containers and groups as groups. Only the geometry comes along,
not the sketches and features. To use the file in the model, ask the agent: it loads it like a STEP file.

Mesh files (`.stl`, `.3mf`, `.amf`, `.obj`) open the same way, for example to check an export before printing. Each
object in the file becomes a part. Units in 3MF and AMF are converted to millimeters, STL and OBJ are read as millimeters.
Lines mark sharp edges and open borders. Section and Explode work, Measure does not: a mesh has no exact CAD geometry.

## Saving and history

![Looking at an earlier version](../help/history.png)

1. **Timeline**: one dot per version, the newest on the right. The agent adds versions as it works, Save adds one too.
2. **Back to now**: leaves the preview.
3. **Make a copy**: starts a new model from the version you are looking at. SOMA asks for its name, then opens it with a history of its own. The model you copied stays as it is.
4. **Restore**: makes the version you are looking at the current one. It is added as a new version, nothing is lost.

The first look at an older version of a large model can take a few minutes: SOMA reads the STEP file of that version.
The viewer shows that it is loading, **Cancel** or Esc stops it. Versions the agent built and committed in this session
open at once.

A model is a single `.soma` file with code, results and the whole history. The first Save asks where to put it,
after that Ctrl S saves to the same file. Copy or send the file like any other document. Double-clicking a `.soma`
file opens it in a SOMA window of its own (after installing with the installer on Windows or macOS; the portable ZIP on
Windows and the Linux packages do not register it). A model can be open in one window at a time.

Two entries in the model menu put the model into another file, and they mean different things:

- **Make a copy …** (Ctrl Shift S) makes a new model. SOMA asks for its name (`<name> copy.soma` next to the original
  is suggested) and opens the copy. It has everything the model has now, changes not saved yet included, and a history
  of its own that starts with one version. The original stays as it is, its file and its history too. While an older
  version is shown in the timeline, the entry reads **Make a copy of this version …** and copies that version.
- **Rename or move …** gives the model's file another name or place. It stays the same model, with its history and its
  conversations with SOMA AI. The previous file goes into SOMA's backups (Settings › Storage › Backups), so no second
  file of the same model stays behind. If the previous file was saved on another computer in the meantime, it stays
  where it is.

A model opened as a folder has neither: copy or move the folder in the file manager.

SOMA works on a copy of the model on this computer and writes it into the file when you save. If the file is in a
shared folder and someone saves it on another computer, SOMA notices: opening the model from Recent compares it with
the file and asks which version to open, and Save asks before replacing the other version (Replace keeps it as a
backup, Make a copy makes your version a new model with a file of its own).

## Export

![The export menu](../help/export.png)

1. **Scope**: all parts, or only the selected one.
2. **Mesh settings**: closed by default, click to open. Units, the axis pointing up and the mesh density for STL, 3MF, AMF, OBJ, GLB and GLTF. "Auto" writes GLB and GLTF in meters with Y up, as game engines (Unity, Unreal, Godot) and Blender expect them, and the other formats in millimeters with Z up, as slicers expect them. "Coarse" gives fewer triangles, for example for a game, "Fine" smoother curves. The settings are remembered, and the closed row shows what differs from Auto.
3. **Formats**: for 3D printing (STL, 3MF), CAD (STEP, IGES), graphics and 2D (DXF, SVG). All parts become one file per part in a folder you choose.
4. **As one STEP file**: the whole model in a single STEP file, with the groups as sub-assemblies and the names and colors of the parts, for other CAD programs. Purchased parts such as screws are included, reference parts too, in a group "Reference".
5. **Everything as ZIP**: the whole model with code, results and history, for someone without SOMA.
6. **As CadQuery script**: the model as plain CadQuery for CQ-editor, VS Code with ocp_vscode and other tools, without SOMA.

If a mesh is not closed, the message after the export says why, for example which faces could not be meshed and where they are.

Reference parts (for example an imported circuit board) are not included in "All parts".

## CadQuery scripts

SOMA works with plain CadQuery scripts in both directions.

- **In:** **New from CadQuery script** in the model menu makes a new model from a `.py` file. The script stays as it is, the
  original is kept in `inputs/`. Scripts for CQ-editor (`show_object`), for VS Code (`ocp_vscode`) or with a variable
  `result` build in compatibility mode: the build shows a warning, the parts take their names and colors from there. Ask
  the agent to convert the script to `add_part()` and `param()`, then you get groups and the Parameters panel.
- **Out:** **As CadQuery script** in the Export menu writes one `.py` file. Your code stays the same, only the `from soma
  import` lines are replaced by a marked block that provides `add_part()`, `param()` and the standard parts. The values
  from the Parameters panel are in it. A model with modules in `parts/` becomes a folder with `soma_compat.py`. Animations,
  drawings and analyses stay in SOMA.
- **Back again:** import an exported script with **New from CadQuery script**. The block is removed, your original imports
  and the values of the Parameters panel come back. Leave the block unchanged, otherwise SOMA keeps it as it is.

The block and the standard parts are under the Apache License 2.0, so the exported script is yours like any model.

## Your own folder

**Open folder** (model menu, or the arrow next to New model) uses SOMA in a folder of yours, for example a Git repository.
The folder itself is the model: there is no .soma file to save, and your files stay where they are.

- **Entry point:** `model.py` if there is one. Otherwise SOMA asks which script builds the model (plain CadQuery with
  `show_object` or `result` works too), or creates `model.py` from the template.
- **Before anything changes**, SOMA lists what it creates and what it changes, with Cancel. It creates `.soma/` (app
  data, cache and skills, with its own `.gitignore` for the intermediate results) and `output/`. It adds a marked section
  for SOMA to `AGENTS.md` and a line pointing to it to `CLAUDE.md`, or creates the two files. Changed files are backed up
  first. Packages the model needs go into `.soma/requirements.txt`, a `requirements.txt` of yours stays as it is.
- **Git:** SOMA creates no repository and commits nothing here. If the folder is a repository, the history shows its
  commits. A version shows in the viewer if its commit contains `output/model.step`. **Restore** and **Make a copy** are not available:
  commit yourself or ask the agent. Without a repository of its own (no Git, or the folder sits inside a larger
  repository) the history stays empty and says why.
- **Saving:** Ctrl S writes the editor's changes into the folder. **Export › Everything as ZIP** makes a copy as a file,
  without the Git history.
- **Start page:** the card says "Folder". The bin only removes it from the list, the folder stays. If you move or rename
  the folder, the card says "folder missing": open it again with **Open folder** at its new place.

## Settings

![Settings](../help/settings.png)

1. **General**: the tabs of the agent area when a model opens, the start page (checking GitHub for new versions, the tutorial card), the build time limit (10 minutes unless you change it, or no limit) and external agents (see "External agents").
2. **Tabs when a model opens**: up to three, the first one is in front. Each is SOMA AI, an empty terminal, one of the agents (Claude Code, OpenCode, Codex, Gemini CLI) or your own command, to start other agent harnesses or command line tools automatically. By default only SOMA AI opens.
3. **Viewer**: mouse buttons like in your CAD program, zoom direction, perspective or orthographic, display when a model opens, units (millimetres or inches) and decimal places of measurements. With inches, measuring, the selection, the section and analyses show inches (FEM stresses in psi and forces in lbf), the model stays in millimetres and the agent learns that you work in inches. Inch screws to ASME B18.3 (`1/4-20`, `#10-32`) with their holes are among the standard parts the agent uses.
4. **SOMA AI**: sign in and out, the model SOMA AI thinks with (with a search) and its effort, what the conversation of the open model used, what SOMA AI may do, and the note about its risks again.
5. **Skills**: edit the built-in skills or write your own. They are available in every model. Models whose copy of the skill was not changed there take over your version.
6. **Shortcuts**: all keys and mouse actions.
7. **Storage**: how much space SOMA's data takes, and clearing the preview cache.
8. **About**: versions, components and the agents found, and the folders of SOMA including its logs.

Your own command is typed into a terminal in the model folder each time a model opens, like an agent started with +.
It runs with the model's Python, so `python my_tool.py` finds the model's packages. When the command ends, the terminal
stays open with its output, and the arrow up key brings the command back. The command is stored only in the settings on
this computer, never in a model, so a model file from someone else cannot start anything. An agent that is not installed
still gets its tab, the terminal then says that the command was not found.

## When something goes wrong

- **Build failed**: a red card in the viewer shows the error and the line. "Send to agent" asks the agent to fix it, "Open code" shows the line. The viewer keeps showing the last model that worked.
- **Warning sign next to the model name**: SOMA found a problem in the model folder (for example a missing file). It only reports, it does not repair anything by itself. Ask the agent or fix it yourself.
- **Building takes long**: turn off "Auto on" in the build status and build with Ctrl B when you are ready.
- **The agent does not start**: check under "Agents" on the start page whether it is installed.
- **SOMA AI says the sign-in does not work any more**: the key was removed at the provider, its credit is used up or the plan ended. **Choose a sign-in** on the message, or Settings > SOMA AI, signs in again. Your conversation stays.
- **SOMA AI stopped unexpectedly**: **Start SOMA AI again** on the message. The conversation and the model are kept.
- **Reporting a problem**: "Copy system info" under Settings > About copies the versions and the end of SOMA's log, paste it into the bug report. The full log is in the folder "Logs" there. It stays on your computer, SOMA sends nothing by itself.
