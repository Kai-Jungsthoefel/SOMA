# Changelog

All notable changes to SOMA. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), version numbers
are major.minor.bugfix. New entries collect under "Unreleased" and move into their own section with date and Git tag when
the version is bumped.

## [Unreleased]

### Added

- Make a copy of a model: "Make a copy …" in the model menu (Ctrl Shift S) asks for the name of the copy (`<name> copy.soma` next to the original suggested) and opens it as a new model, with everything the model has now, changes not saved yet included, and a history of its own. The original stays as it is, its file and its history too. Any version in the timeline can be copied too: "Make a copy" next to Restore, or "Make a copy of this version …" in the model menu while the version is shown.
- SOMA in the browser (`web/`), experimental for now: the same app as a web page, with a server that runs SOMA's main process, Python, the terminals and the agents, one user per server (for example a container of their own). Viewer, code, history, parameters, measuring, drawings, analysis, terminals with Claude Code or another agent, SOMA AI and `soma render` work as on the desktop; images and videos are rendered in your browser. Models stay on the server: opening uploads a file or picks one on the server, saving and exporting download the file or keep it on the server. A reload or a lost connection keeps the open model, running builds and terminals with their output. In the browser New model is Alt+N and the columns are Alt+1/2/3 (Ctrl belongs to the browser there). Sign in with ChatGPT works there by pasting the address the sign-in page ends at. See `web/README.md`.

### Changed

- "Save as …" is now "Rename or move …", which says what it always did: the model stays the same (its history, its SOMA AI conversations, its place under Recent) and lives in the new file from then on. Its previous file now goes into SOMA's backups (Settings > Storage > Backups), so no second file of the same model stays behind; if it was saved on another computer in the meantime, it stays where it is. For a separate version, use "Make a copy …". Ctrl Shift S, the usual shortcut for "Save as", makes a copy. External agents that save under another path (`soma mcp`, `soma app save --path`) rename or move the file the same way.
- When the model file was saved on another computer, Save offers "Make a copy …" instead of "Save as …": your version becomes a new model with a file of its own, and the other version stays in the file.

### Fixed

- Files panel: the folder button at the top opens the working folder, which the panel shows. Before, it showed the model's `.soma` file once the model was saved.
- File tree: in a large folder (a folder opened with "Open folder", for example a repository), folders could look empty although they were not. The list stopped silently after 2000 entries or 5 levels. It now reads the upper levels first, and a folder beyond that is read when you open it.
- External agents: a render that takes longer than 15 minutes (a long video) in a SOMA without a window (headless) is no longer cut off. The window counted the render as no work and ended itself as unused.
- Linux: after saving a file in the editor, later changes to it by the agent or another program went unnoticed: no automatic build, the editor kept the old text. The app now watches each folder of the model itself (Node watches file by file on Linux and lost a file replaced on saving).
- Linux and macOS: `git push`, `git fetch` and `git clone` over HTTPS work in SOMA's terminals. The bundled Git there couldn't find its HTTPS helper ("git: 'remote-https' is not a git command"), and `git init` warned about missing templates.
- Linux AppImage: a model's environment kept pointing to the Python of the AppImage's first start. The AppImage runs from a new temporary folder on every start, so `.soma/env/bin/python -m soma` and `pip install` in SOMA's terminal failed from the second start on. Opening the model now points the environment to the current Python again, also one that an earlier version left pointing to a Python that is gone. A `.soma/env` that is a link to another folder is reported and left as it is.
- Linux AppImage: SOMA now notes the AppImage file itself as the program that `soma` starts when an agent needs SOMA and it is closed. Before, it noted the temporary folder of its last start, which is gone once SOMA ends. The setup command for external agents in Settings still needs SOMA to run on an AppImage.

## [1.1.0] - 2026-11-29

SOMA 1.1. Agents outside SOMA, such as Claude Code, Codex or Cursor, can now use SOMA through its MCP server, also without a window until they show you the result. Also new: components (SOMA models inside a model), FreeCAD files without FreeCAD, inches, web search and purchased parts for SOMA AI, and sign-in with GitHub Copilot. Models made with 1.0 keep working.

### Added

- External agents: agents outside SOMA, such as Claude Code, Codex or Cursor, can use SOMA through its MCP server (`soma mcp`). They create or open a model in a SOMA window, build it, look at it (a rendered picture, or the window as you see it), save it as a `.soma` file and bring the window to the front to show you, starting SOMA when it is closed. Settings > General > External agents has the setup command for each agent and a switch (on by default); the window says when an external agent is at work. The agent works without a SOMA window until it shows you the result (headless): building, rendered pictures and saving work the same, the window comes up when SOMA has to ask you something or you open the same model, and an unused one ends by itself after 15 minutes. The same tools as commands for agents without MCP and for scripts: `soma app status|new|open|show|save|screenshot`. `soma render` from any shell opens a model no window has without a window too. External agents can render videos of animations and install extra Python packages for a model. The agent in SOMA's own terminal gets none of these tools even when the MCP server is set up for all folders: it works with the `soma` commands as before.
- Double-clicking a `.soma` file opens it in SOMA (installed versions), always in a window of its own, so the work in an open window goes on.
- A model file in a shared folder: when it was saved on another computer, opening the model from Recent compares it with the file and asks which version to open, and Save asks before replacing the other version (Replace keeps it as a backup).
- Components: another SOMA model inside this one, for example a drawer used several times in a workbench (discussion #21). Import a `.soma` file or a model folder and choose "Linked" or "Copy". A linked component shows in the structure tree when its original changed and updates with one click; right-click it to open the original in a second window. Each instance can have its own parameter values, and models can name anchor points so the agent places components by name. "Export as CadQuery" takes components along.
- SOMA AI can search the web and read web pages, for example to find a part to buy with its STEP model and download it into `inputs/`. It searches with the search of your provider (ChatGPT, OpenAI, Anthropic, Google Gemini; through pi-web-search, MIT, which comes with SOMA). Before it opens a website it asks you, once per site if you like; switch off "Ask before opening websites" in Settings > SOMA AI and it goes ahead without asking. It names itself honestly, never reaches this computer or your local network, does not overwrite files, and when a shop refuses or needs a sign-in it gives you the link instead of trying to get around it.
- Purchased parts: SOMA AI finds free CAD models of common parts in open libraries (FreeCAD parts library, CC-BY 3.0, and Adafruit CAD parts, MIT), downloads them into `inputs/` and notes source and license in `NOTES.md`. A new skill "Purchased parts" tells the agent where a part comes from (standard parts, open libraries, the manufacturer or shop, the data sheet with its dimension drawing, outside dimensions only as a last resort), what to do when a shop only works in a browser, and to note supplier, part number and price.
- Skills stay current: opening a model brings its skills to the version of the app, after an update or after you edited a skill in Settings (an open model follows right away). A copy changed in the model stays as it is, its card offers "Take over current version". The replaced copies go into the backup.
- FreeCAD files (`.FCStd`) without FreeCAD: `import_assembly("inputs/bracket.FCStd")` in `model.py` brings in the objects that are visible in FreeCAD, with their names and colors, App::Part containers and groups as groups, like a STEP file. Only the geometry comes along, not the sketches and features. Objects that cannot be read (a damaged shape, a link to another file) are named in the build's warnings. Click an FCStd file in the file tree to look at it and measure it in the viewer. On the command line, `soma fcstd info` lists the parts of a file and `soma fcstd convert` writes it as a STEP file.
- Inches (discussion #22): Settings > Viewer > Units shows measurements, the selection, the section and analyses in inches; FEM shows stresses in psi and forces in lbf. The model stays in millimetres, nothing is rebuilt. The agent gets millimetres with inches added and learns that you work in inches, so it gives parameters you think of in inches the unit "in". Switching the units does not interrupt SOMA AI while it answers, and agents in terminals that are already open learn the new units at their next `soma build`.
- Number fields in the Parameters panel and the section take calculations (`20 - 2.5`, `2 * (3 + 4)`) and lengths in another unit: `1.5 in` in a mm field becomes 38.1, `6 mm` in an inch field 0.2362. Mixed numbers in inches are read the US way: `1-1/2` and `1 1/2` are 1.5 in an inch field, `1-1/2 in` works in a mm field. The tooltip of the field lists what it takes.
- Technical drawings in inches: `Sheet(..., units="in")` dimensions lengths, diameters, radii and tolerances in inches with three decimals and no leading zero as in ASME Y14.5 (`.250`, `1.500`), and the title block says DIMENSIONS IN INCHES. ANSI sheet sizes A to E next to the ISO ones. The Drawings view shows a clicked dimension in the drawing's units.
- Standard parts: inch socket head cap screws to ASME B18.3 (#0 to 1 in, UNC and UNF), e.g. `Screw("ASME B18.3", "1/4-20 x 3/4", at=...)`, with matching clearance holes, counterbores and tap holes. Size and length in inches, the geometry stays in mm. `pick_length` for inch screws takes the unit of the minimum length (`unit="mm"` for one from the geometry) and returns inches.
- Sign in to SOMA AI with GitHub Copilot (issue #25): "Sign in with GitHub Copilot" in the set-up of SOMA AI and in Settings > SOMA AI opens GitHub and shows a code to type there. The models of your Copilot plan appear in the model menu, Claude Opus 5.5 is chosen when your plan has it, otherwise Claude Sonnet. A model your plan does not offer gets a clear message instead of an error.

### Fixed

- SOMA AI shows tool errors such as failed web searches as failed steps, including in reopened conversations.
- `soma render` gives up after a minute with a message when the app's render window does not start (for example when WebGL does not work with the graphics driver), instead of waiting up to 15 minutes (issue #24).
- `soma build` no longer builds the same code twice: when it waited for a build of the app (which builds after every change) and no file changed since that build started, it takes its result. Before, the wait doubled and an agent's time limit could stop it (issue #24). `soma build --force` builds again anyway.
- A `.soma` file opened by double-click (or with "Open with") shows the model right away instead of the start page.
- A FEM load case in `analyses/` can use `from model import ...` like animations and drawings. Before, it failed with "Part name ... is already taken".
- `soma anim check` no longer reports collisions of parts the animation hides at that moment.
- `soma anim list` and `soma drawing list` end with an error code when a file has an error.
- Starting the render window no longer writes two harmless ResizeObserver messages into the log as errors.
- Started with a command of the `soma` tool (for example through a link named `soma` that points to the app), SOMA says that it is the app, not the tool, and ends, instead of opening another window while the command waits (issue #24).
- The file tree highlights an image, STEP, mesh or video file you click, like a PDF, instead of keeping the last file highlighted. Going back to the model highlights the file open in the code again.

## [1.0.0] - 2026-11-22

SOMA 1.0. It brings its own agent, SOMA AI, so you no longer need a coding agent to design with SOMA. Models made with 1.0 keep working in later versions, changes that break them only come with a new major version.

### Added

- Voice input for SOMA AI: the microphone next to the chat input turns what you say into text, on this computer. Nothing you say leaves it. The first click asks for your language and downloads the speech model once (Parakeet TDT 0.6B v3 by NVIDIA, 487 MB, 25 European languages, license CC BY 4.0). Click to speak, click again for the text: it lands in the input where the cursor is and is not sent, so you can read it first. Esc drops a recording. Settings > SOMA AI shows the model and removes it. Before the download SOMA checks that the speech engine runs on the computer (on macOS it needs macOS 14 or newer). Behind it is sherpa-onnx (Apache 2.0), which comes with SOMA.
- SOMA AI: an agent built into SOMA, for everyone without a coding agent of their own. It is a chat instead of a terminal, the first tab of the agent area. Sign in with ChatGPT or with an API key (Anthropic, OpenAI, Google Gemini, OpenRouter, OpenCode Zen or Go), describe the part or add a photo of a sketch, and follow what it does in plain words, with the time it has been working. When it needs to know something, it asks all its questions at once, with answers to click or in your own words. Earlier conversations of a model can be continued. The model menu has a search. Settings > SOMA AI shows the sign-ins, the model, what a conversation used and what SOMA AI may do. The tutorial introduces SOMA AI, shows in the + menu how to use your own agent instead, and says that you never have to touch the code. It stays in the model's folder: looking at or changing files outside it, downloading and installing software ask you first, dangerous commands are stopped. A note before the first message names the risks. "Send to agent" in the viewer puts the part, measurement or markup into its input. For the best results we recommend Opus 5.5 or GPT-6.2 Astra. The model list also brings models that came out after your version of SOMA, such as GPT-6.2 Sol: it loads the newest list from pi.dev for your sign-ins. Behind it is pi (pi.dev, MIT), which comes with SOMA. Agents in a terminal such as Claude Code work as before.
- Play or pause static FEM deformation in Analysis. Solved colors and values stay fixed during the shape cycle. On narrow canvases, compact controls flow into rows while the close button stays visible. Thanks to Ryan Hailey (fork RyanHailey21/SOMA, issue #12).
- "As one STEP file" in the Export menu: the whole model in a single STEP file with its groups as sub-assemblies, part names and colors, for other CAD programs. Purchased parts such as screws are included, reference parts too, in a group "Reference". On the command line: `soma export --assembly --format step` (issue #11).
- Video tutorial on YouTube (7 min, from installing to export): "Watch video" on the start page card and at the top of Help opens it in your browser.
- Settings > General > Build time limit: how long a build may take before SOMA stops it, from 5 minutes to 2 hours or no limit. The default stays 10 minutes. The message of a stopped build says where to raise it (issue #13).
- A loading screen while a new model is created ("New model", the tutorial, a CadQuery script): it shows at once, names the step (first build, version history, opening) and stays until the viewer, the files and the agent panel have loaded the model. Before, the old model stayed on screen for several seconds without a sign that anything happened. The tutorial's tour starts once the model is loaded.

- A layout for narrow windows such as phones: below a width of about 760 pixels SOMA shows one view at a time, chosen in a tab bar at the bottom (Model, Agent, Parameters, More), instead of the columns side by side. "More" holds the files, the code, analyses, animations, drawings, skills, help and settings. The start page, Settings and Help fit the width too. Widening the window brings back the columns as they were. Mainly for the web version (issue #14).
- SOMA AI: an effort setting, how long SOMA AI thinks before it acts (Low to Max, the levels the model offers). The button next to the model below the chat input and Settings > SOMA AI change it, for the open conversation and new ones. More effort gives better models, so the recommendation now says High effort or more.
- Settings > General > Tabs when a model opens: up to three tabs of the agent area that open with every model, the first one in front. Each is SOMA AI, an empty terminal, one of the agents (Claude Code, OpenCode, Codex, Gemini CLI) or a command of your own, for example a tool that runs in a terminal. A command is typed into a terminal in the model folder with the model's Python, and the terminal stays open when it ends. It is stored only on this computer, never in a model (issue #18).

### Changed

- A model opens with only SOMA AI in the agent area. The empty terminal that opened next to it is one click away under +, or set it under Settings > General.
- Settings sorted anew: a new tab General comes first, with the tabs when a model opens, the start page (the check for new versions moved there from About, and the tutorial card can be switched on again) and the build time limit (moved from Viewer). Shortcuts moved behind Skills.
- Electron 44.11.5 (security fixes in Chromium and Node.js), and the patched versions of the libraries undici and fast-uri.
- Large models build much faster. The meshes for the viewer are made on several processor cores while the STEP file is written, parts larger than about half a meter are meshed relative to their own size (a 19 m mast took 96 seconds alone before, now under one), and faces with freeform surfaces get their area for the viewer from the mesh (the measuring tool still measures exactly). On the sailboat from issue #13 (1024 parts) the time after the model's own code went from about 3 minutes to under 1, and the viewer file is a third smaller. Small models look and build as before. `SOMA_BUILD_WORKERS=0` turns the worker processes off (issue #16).
- The CadQuery skill has a new section "Fast builds" for the agent: cut and join many bodies in one call, place copies of identical parts instead of rebuilding them, keep chain links and planks as separate bodies instead of fusing them, check each part only once. On the sailboat from issue #13 fusing two chains alone took 30 seconds, as separate links a fraction of a second.

### Fixed

- History: clicking an older version of a large model seemed to do nothing. Its preview stopped after 2 minutes, while reading the STEP file of a large model takes longer. Now it has no time limit, the viewer shows that it is loading, and Cancel or Esc stops it. Versions the agent commits keep their build as a ready preview even when it goes on working right away, so they open at once. In a folder opened with "Open folder" that has no Git repository of its own, the empty history now says why (issue #17).
- SOMA AI: the chat sometimes stopped following new steps and answers and stayed a little above the end, although nobody had scrolled. Now only scrolling up stops it.
- SOMA AI: after "Load file" for an older `.soma` file, the chat continued the later conversation, which talks about a state the folder no longer has. Now a new conversation starts, the earlier one is still under "Earlier conversations".
- SOMA AI: a reopened conversation shows "Worked for …" for its earlier tasks again.
- SOMA AI: the field for your own answer to its questions was a single line, so a longer answer ran out of sight. It now wraps and grows with the text. Enter still goes on or sends, Shift+Enter starts a new line.
- Animations were missing after opening a `.soma` file on another computer (the file holds their code, not the built animations): they are built again after opening.
- Analyses were gone after opening a `.soma` file on another computer, because their results are too large to go along. Now the file keeps a list of them: the Analysis tab shows each with its values as saved and "Compute" to calculate it again, and `soma analyze list` names them for the agent.
- Exporting a single part as STEP or BREP could write only a shell instead of a solid, when the part was a CadQuery compound holding one solid. Thanks to SukbeomH (fork SukbeomH/SOMA) for spotting this.
- "Open folder" is more careful with the folder: a `model.py` that appears while the confirmation is open is kept instead of replaced, `.soma/project.json` is backed up before it changes (an unreadable one is listed as a change first), and a folder where `.soma` is a file is refused with a message before anything is written. Thanks to vasilipuchko (fork zihotki/SOMA).
- The viewer fits the model again when a rebuild takes it out of the picture, for example when the agent replaces the starter box with a table. A small change keeps the camera where you put it. "Fit" in a viewer narrower than high no longer cuts off the sides.
- Drawings were missing after saving and opening a `.soma` file: the "Drawings" view said "No drawings yet", although the PDFs were there. The file now keeps the list of sheets. For files saved before, the view names the drawing files that are not built yet, with a button to build them. Opening a `.soma` file also keeps the files' modification times, so sheets no longer show "older than the code" right after opening.
- SOMA AI: a model chosen below the chat input is now also the one Settings > SOMA AI shows and new conversations start with.
- SOMA AI: the chat follows new steps and answers while you are at its end, also while an answer is still being written. Scrolled up, it stays where you read.
- SOMA AI no longer works unseen: when it starts working or asks something, the agent area opens if it was collapsed, and a question brings its chat to the front.
- SOMA AI: when the ChatGPT sign-in has expired, the chat says so and offers "Sign in again", instead of "Something went wrong at the AI service. Try again", which could never help.
- SOMA AI asks fewer rounds of questions: at most once before a task and only what really matters, otherwise it picks sensible defaults and names them.
- `soma drawing build <file>` without a list of sheets (for example in a cloned folder) builds all drawings, so `output/drawings.pdf` keeps every sheet instead of only that file's.

## [0.11.0] - 2026-11-03

### Added

- Skill "Plasma cutting" for parts cut from metal plate on a CNC plasma table: kerf and accuracy, smallest holes, islands that fall out of text and cutouts, webs, heat distortion, tab and slot for welding, one DXF per plate. Settings for material, plate thickness, kerf and the smallest hole that is cut.
- Click an STL, 3MF, AMF or OBJ file in the file tree to look at it in the viewer, like STEP files, for example to check an export. Units in 3MF and AMF are converted to millimeters, sharp edges and open borders are drawn as lines. Section and Explode work, measuring does not, since a mesh has no CAD geometry.
- Mesh settings in the Export menu for STL, 3MF, AMF, OBJ, GLB and GLTF: units (mm or m), the axis pointing up (Z or Y) and the mesh density (coarse, normal, fine), for example for game engines. `soma export` takes them as `--units`, `--up`, `--detail` and `--tolerance`.
- Warnings from a mesh export (a mesh that is not closed) now show up in the app's message after the export, not only on the command line.

### Changed

- GLB and GLTF exports are now in meters with Y up, as the glTF format defines it. Before, a part of 100 mm arrived 100 m tall in Blender or a game engine. Each part is one mesh instead of one per CAD face, and the mesh density follows the part size like the other mesh formats instead of a fixed, very fine one.
- The Windows installer is about twice as fast: it unpacks straight into the installation folder instead of extracting to a temporary folder first and copying from there. The installer download is larger in exchange (about 620 instead of 470 MB).
- When a mesh export (3MF, AMF, STL, OBJ) warns that faces could not be meshed, it now names each face with its type, area and location, and marks tiny ones as a probable sliver, for example where two rounds meet.

### Fixed

- The macOS app no longer changes its own files while it runs: Python wrote cached bytecode into the app bundle, which breaks the code signature. The bundled Python now comes precompiled and writes no cache, so model folders no longer get a `__pycache__` folder either. Thanks to Mike O'Connor (fork mjoconr/SOMA) for spotting this.
- Some STEP files could not be shown in the viewer ("Step file does not contain an assembly"), for example a single body like a logo from another CAD program. They now open with one part per body, keeping names and colors where the file has them. `import_assembly()` reads such files too, and `import_step()` no longer drops all bodies but the first when a file has several side by side.
- Saving could crash with "A JavaScript error occurred in the main process: file data stream has unexpected number of bytes" when a file of the model changed while it was being packed, for example by a build or the agent. No build starts while the model is being saved or exported, a file that changes anyway is packed a second time, and if it keeps changing, saving reports it instead of crashing.

## [0.10.2] - 2026-10-24

### Added

- Search field above the file tree: it shows only files whose name contains the text, with their folders opened.
- Videos in the Animation tab are sorted by folder, and each folder can be collapsed (remembered per model), so the agent's many short clips no longer hide the main videos.
- Right-click a video in the Animation tab, or click "…" in the video player, to show it in the file tree or in Explorer, rename or delete it.
- The video player has a mute button (M) and a volume slider. Both are remembered.

### Changed

- Folders in the file tree start collapsed. The folder of a file you open in the editor opens by itself.

### Fixed

- Exports as 3MF, AMF, STL and OBJ are now one closed, manifold mesh per body with shared vertices. Before, every CAD face was its own patch, and slicers reported open edges and repaired the mesh, sometimes leaving a crack in the wall along a fillet. Degenerate triangles at the corners of fillets are gone too. Curves are meshed a bit finer (at most 0.05 mm deviation). If a mesh still cannot be closed, for example for an open surface, `soma export` prints a warning.

## [0.10.1] - 2026-10-22

### Added

- The guide (F1) and the README explain how to work with an agent app such as the Codex app or Claude Desktop instead of an agent in SOMA's terminal.

### Changed

- "Send to agent" also copies its note to the clipboard, so you can paste it into an agent app outside SOMA. Without an open terminal it no longer shows an error, the note is in the clipboard.

### Security

- The bundled Python environment uses Pillow 13.0.0 and aiohttp 3.14.4, which fix several reported vulnerabilities (crafted image files, HTTP server limits).

## [0.10.0] - 2026-10-22

### Added

- "Open folder" uses SOMA in a folder of yours, for example a Git repository: viewer, skills, agent instructions and `soma`, without a .soma file. Before anything changes, SOMA lists the files it creates and changes, with Cancel. It adds a section to `AGENTS.md` and a line to `CLAUDE.md` (backed up first), leaves your Git history and `requirements.txt` alone, and never moves or deletes the folder.
- "Copy path for agent app" in the menu for new tabs copies the model folder, so an agent app such as Claude Desktop or the Codex app can work on the model. SOMA shows its changes, and `soma render` works from there too.
- `soma anim build`, `info` and `check` warn about motion that plays back differently than written: jumps within one frame, turns so fast that they wobble between frames, and parts that are still hidden at the end.
- `add_part(..., alpha=)` sets the opacity of a part. A reference with `alpha=1` is opaque, for scenery in animations such as a floor or a logo, and still stays out of `soma export --all`.

### Changed

- Free parts moved with `to()` in an animation follow a rigid-body screw path: a turn runs on the arc about its axis instead of wobbling around the model origin. Animations that combine a large turn with a large shift in one `to()` take a different path than before.

### Fixed

- Long animations with many steps build much faster (a two-minute animation in seconds instead of many minutes), so the app shows them again.
- `soma analyze fem` no longer stops with a raw mesher error when several parts cannot be meshed together (for example parts that overlap slightly). It explains the likely cause and suggests mesh sizes. If only the check with the coarser mesh fails, the result is kept with a note.
- `soma` writes its output as UTF-8, so ° and ² show correctly in agent apps outside the SOMA terminal.
- `soma analyze fem` run from an agent app (through `.soma\env`) finds the bundled CalculiX. Before, it fell back to the built-in solver, without contact and bolt preload.

## [0.9.0] - 2026-10-16

### Added

- The start page shows a small label next to the version number when a newer version is available on GitHub, it opens the release page. Turn it off under Settings > About.
- Click a STEP file in Files to view it in the 3D viewer, with measuring, section, explode and the structure tree. "Back to model" returns to your model, builds wait until then.
- "New from CadQuery script" in the model menu: make a model from an existing CadQuery script, with a loading screen while it builds for the first time. Scripts with `show_object()` (CQ-editor), `ocp_vscode` or `result` build as they are.
- "As CadQuery script" in the Export menu: the model as plain CadQuery that runs in CQ-editor, VS Code and other tools without SOMA, with parameters and standard parts. Importing it again gives back the original code.
- `soma cadquery export` and `soma cadquery import` on the command line, and the on-demand skill "CadQuery scripts" for converting scripts to `add_part()` and `param()`.
- A portable ZIP for Windows on the releases page, to run SOMA without installing it.
- Origin and main axes in the 3D viewer (red X, green Y, blue Z): the new button next to the view cube or the display menu turns them on. Settings > Viewer shows them for every model.
- A log file for bug reports (`logs/soma.log` in the app data): errors, builds, which agent was started and its version. "Copy system info" under Settings > About now adds the end of the log, the folder is listed there and under Storage. Nothing is sent anywhere.

### Changed

- A tidier start page: Recent models come first, with a filter by name. New model and Open sit next to the title, "From CadQuery script" in the arrow menu of New model. The agents take less space, and any other CLI agent works too. "Back to …" names the open model, Esc goes back as well.

### Fixed

- The cards of Measure, Section and Explode no longer hide behind the banner of a version preview.

## [0.8.0] - 2026-10-13

### Added

- "Import" button next to Export: choose files in a file dialog to add them to `inputs/`, the same as dragging them into the window.
- "Drawings" on the left: all technical drawings in one view next to the 3D viewer, with size, scale, warnings and "older than the code" above each sheet, and buttons to open the code or DXF, rebuild or send a sheet to the agent.
- Click a view on a drawing to look at the model from that direction (a section sets the section tool to the same plane, a detail zooms in), click a dimension to see its points and value on the model.
- PDF viewer: single page or all pages, page previews on the left, fit the whole page.
- Text in drawing PDFs can be selected and quoted to the agent (it was drawn as outlines only). Rebuild older drawings to get it.
- Export drawings from the "Drawings" view: all sheets as one PDF, each sheet as PDF, DXF or both into a folder, or a single sheet.

### Changed

- PDF viewer: no floating "Quote to agent" button next to selected text any more; the button in the bar turns orange instead.
- `soma drawing build` writes more to `.soma/drawings/index.json` (parts, axes and section planes of the views, model points and positions of the dimensions, positions of warnings), so the app can link sheet and model.

## [0.7.2] - 2026-10-13

### Fixed

- Agents that run their commands outside the app's terminal (seen with Codex on Windows, which uses a background service with the environment of another program) can use `soma render` again: it now finds the running app without the terminal's environment variables.

### Added

- `soma build` notes when the shell lacks the environment of the app's terminals and says how to call `soma` and `pip` instead.
- New skill "Shell environment" (on demand for new models): what the agent does when `soma` or `pip` is not found, or umlauts in files look garbled in Windows PowerShell.

## [0.7.1] - 2026-10-12

### Fixed

- Measuring no longer gets stuck at "The model has been rebuilt in the meantime" after the agent ran `soma build` in the terminal. The viewer now picks up builds made outside the app, and the measuring tool reloads the model itself if it still finds an older one.
- Two builds of the same model (the app's automatic build and `soma build` in the terminal) no longer write into the same files at once. The second one waits and says so in the terminal. Viewer files are replaced in one step, so the viewer and the measuring service never read a half-written file.

### Changed

- Time limits in the app: builds, animations and exports may take 10 minutes (was 5), analyses run again from the app 60 minutes (was 5).

## [0.7.0] - 2026-10-12

### Added

- The packages include `THIRD_PARTY_NOTICES.md` and the license texts of all bundled npm packages.
- `SECURITY.md` explains how to report vulnerabilities privately, and issue templates ask for the system info from Settings > About.
- Tutorial for new users: the start page shows "New to SOMA?" with "Start tutorial" and "Got it". The tutorial opens an example model and walks through the window in ten steps (agent, code, selecting, measuring, mark up, parameters, history, saving and export, help), with the right button highlighted. Help can start it again at any time.

### Changed

- This changelog is now in English, also for older versions.
- Questions such as "Save the model before closing?" appear as a dark window inside the app instead of a white system dialog. Enter picks the highlighted button, Escape cancels.
- Windows: the title bar of the window is dark instead of white.

### Fixed

- New models: the box of the template failed to build with a wall of exactly 3 mm, although the Parameters panel allows 1.2 to 4 mm. The corner radius now grows with the wall.

## [0.6.2] - 2026-10-11

### Fixed

- Linux: On machines with a graphics card the app wrongly switched to software rendering at startup and then no longer started. Now it only switches when the 3D view really gets no WebGL, remembers that and restarts once.

## [0.6.1] - 2026-10-11

### Added

- Installation packages for download under the GitHub releases, for Windows, Linux and macOS (Apple Silicon).
- Linux without a usable graphics driver (virtual machine, remote desktop): the app restarts once with software rendering instead of staying without a 3D view. If that fails too, it says that WebGL is missing.

### Changed

- At startup the app shows a short loading screen until the start page is ready. Before, the empty interface flashed up briefly.

### Fixed

- macOS: The terminal did not open in the installation package. If a shell does not start, the app now names the reason on all systems.
- Linux: The package brings the libraries gmsh needs for FEM (libGLU and a few X11 libraries). Without them the import failed on many systems.

## [0.6.0] - 2026-10-10

### Added

- Installation packages: installer for Windows, AppImage and tar.gz for Linux, dmg for macOS with Apple Silicon, with Python, CadQuery, `soma`, CalculiX and Git included. So far only tested on Windows, the packages are not signed yet.
- FEM with bolts: `study.bolt("Bolt 1")` preloads a bolt from `soma.fasteners`, then the loads act. The result lists preload, tension and shear force at the end and the utilization of the yield strength for each bolt, the contact of the joint shows whether it opens or slips. Without a value 70 % of the yield strength, for plastic parts limited to what the area under the head can carry. Nut, washer and clamped parts are included automatically.

### Changed

- The bundled skills have English file names, for example `3d-printing.md` instead of `3d-druck.md`. Older models keep their copies under the old name, the app still recognizes them as the same skill. Your own versions of bundled skills in the settings move along at startup.

### Fixed

- Overhang in the viewer: the worst spot is labeled "Max" instead of "Min".
- A click on Analysis or Animation in the left bar shows the list instead of opening a result right away.
- FEM: The force carried by a contact is now correct even when the part is also supported elsewhere or the contact presses on the edge of a support. Before, contact force and the balance of the reaction forces could be clearly off there.
- FEM: Meshes with single inverted elements in narrow gaps (for example between washer and nut) are smoothed instead of failing with "distorted elements".
- FEM: No more "-0.0" in forces in the result.
- FEM with contact: A plate held only by the contact (for example a holder with an arm) failed with "a part moves without limit" or "The contact does not settle". SOMA took the search for the contact area for oscillation too early, and the soft fallback law pushed the parts apart. Now the contact is softer (stiffness equal to the Young's modulus instead of ten times, displacements differ by 0.4 %), may search longer, and the fallback law follows the load.
- Skill "Strength with FEM": friction between bolted parts only holds with `bolt()`, the skill now says so.

## [0.5.0] - 2026-10-10

FEM runs on CalculiX and knows contact between parts: lifting off, sliding, with and without friction.

### Added

- FEM with contact: `study.contact("Lid", "Housing")` turns the touching area of two parts into a contact that can lift off and slide, with `friction=` also with friction. The result lists the force carried, the highest pressure, where it is open and where it slides for each contact. The image has the quantity "Contact pressure", the report one line per contact.
- FEM lists all parts that touch each other, with area and whether they are bonded, and points to `contact()`.
- FEM runs on CalculiX instead of the built-in solver, two to three times faster at usual model sizes with the same numbers. CalculiX comes with SOMA (Windows: 53 MB). Without CalculiX the built-in solver still works, only without contact.
- Settings, "About" tab: lists gmsh and CalculiX with version.

### Changed

- FEM: The note that the peak stress depends on the mesh is left out for barely loaded parts (below 2 % of the strength).

## [0.4.1] - 2026-10-10

Help with numbered screenshots that the agent knows as a skill, plus improvements from an agent's review: `soma render` with free direction and hiding, reading PDFs, drawings with text measurement.

### Added

- Help: The "Help" button in the bar (also on the start page, key F1) opens a short guide to all areas of the app, with screenshots on which the elements are numbered. The agent gets the same guide as the skill "Using the app" (by default "On demand") with images, so it can answer questions about using the app.
- Settings, "About" tab: names Kai Jungsthöfel as author.
- `soma render`: free view direction (`--view=1,-2,1`), hide parts or groups (`--hide`) or show only them (`--only`), fit to parts (`--fit`) and `--zoom`. The agent can look inside a model this way without writing an animation.
- The agent can read PDFs from `inputs/`: pdfplumber (MIT) is in the base environment, with text, lines and coordinates.
- Technical drawings: `sh.text_width()` measures text before building, `leader(..., side="left"/"right")` sets the side of the note, `sh.table()` without `widths` fits the columns to the text.
- Animations also address parts by their group (`"Housing/Lid"`).

### Changed

- `AGENTS.md`: The front of a model faces −Y (front view from −Y, X to the right), so agents orient models correctly from the start.

### Fixed

- Technical drawings: The docstring of `Sheet` named the image `.soma/drawings/<name>.png`, the file is named after the ASCII identifier (`Washer_small.png`).
- Markup: The drawing area adapts to the viewer. When it grows, for example because the PDF next to it is closed, the area grows with it instead of staying small in the corner. The mouse wheel zooms around the pointer (up to 8x), dragging with the right or middle mouse button pans, Ctrl+0 fits again. The image for the agent keeps its full resolution.

## [0.4.0] - 2026-10-09

Structure tree in the viewer, Analysis and Animation tabs with a calm report, multi-selection and keys, settings for Viewer, Shortcuts, Storage and About.

### Added

- Structure tree in the viewer: the parts sit at the top left of the view like in CATIA, without background. Collapsed it shows only the model name (with "· 2 hidden" when something is hidden), expanded one level of groups (the next opens on demand) with tree lines, eye and half circle right before each name, references as a group at the end, search, "Show all" at the bottom. F3 opens and closes it. A click in the model highlights the part in the tree, in a collapsed group the group. The same tree applies to the model, the analysis (only the computed bodies) and the animation.
- Multi-selection in the viewer and the tree: Ctrl+click and Shift+click, ranges with Shift in the tree, box selection with Alt + drag in the viewer (left to right fully inside, right to left touching). Dragging across the eyes in the tree hides several parts at once. Keys H (hide), Shift+H (show all), I (isolate), T (transparent), Esc (clear selection). Right-click now also works in the view, for one part or the whole selection. A new "Shortcuts" tab in the settings lists all keys.
- "Analysis" and "Animation" tabs in the left bar, a dot signals something new from the agent. Analysis shows the list of results and a calm report: one big number, whether it holds, the critical parts with a jump to the spot, the assumptions one line each to expand (supports, forces, material, mesh), the parts as a table, computation and notes. Animation shows animations and videos, the steps from the subtitles (a click jumps there) and the videos of the animation.
- Analysis in the view: narrow legend at the bottom right, the scale is set with the "Auto ▾" button in it, display options in a bar at the bottom (safety factor, stress and now displacement, exaggeration, load case), force and minimum value as labels at their place. Animation: playback bar at the bottom with markers for the steps. The × in the bar returns to the model.
- Settings, "Viewer" tab: mouse bindings like SolidWorks, Fusion 360 and Inventor, Onshape, Creo, NX and Blender or Rhino, with legend. Reversible zoom direction. Orthographic view without vanishing points, the image stays put when switching. Display when a model opens (edges, wireframe, transparent). Decimal places for measuring (0 to 4), the text for the agent keeps three. Everything applies immediately.
- Settings, "Storage" tab: how much space SOMA uses on the computer, split into models, backups, preview cache, start page images and your own skills, with a button to open the folder. The preview cache can be cleared.
- Settings, "About" tab: versions of SOMA, soma, Python, CadQuery, OCP, Electron and Git, detected agents, folders and all components with license. "Copy system info" puts the details for a bug report on the clipboard.

### Changed

- The "Parts" tab and the switch at the top left of the viewer are gone: parts are in the structure tree, analyses and animations in their tabs. The sidebar is closed on first start.
- `soma analyze fem` also writes Poisson's ratio and density per material into the result, and whether the mesh size was chosen automatically, for the report.
- In the viewer only a left click selects, no longer also the right or middle button. So briefly rotating or panning with these buttons selects nothing.

## [0.3.0] - 2026-10-09

Technical drawings, your own skills, the `.soma` file format and the DXF view.

### Added

- DXF view: DXF files open in the code panel with a click in the file tree, drawn like the technical drawings (line types, hatches, dimensions, text). Zoom with the mouse wheel, pan by dragging, show and hide layers, size and coordinates under the pointer. "Mark up view" gives the visible area with its coordinates to the agent. When the agent changes the file, the view redraws and keeps the area. What cannot be drawn (for example 3D solids) is named in a note.
- Your own skills: "Settings" at the bottom of the left bar (grayed out before) and on the start page opens the settings. There you can change bundled skills and create, duplicate, import from Markdown files and delete your own. The editor with preview checks header, settings and placeholders as you type. Your own skills apply to all models on this computer and are switched on and off in the "Skills" panel like the bundled ones. Changed bundled skills can be reset at any time, deleted and replaced files go to the backup.
- Technical drawings: the agent describes a drawing in `drawings/*.py` (`soma.drawing`) with views, sections, details, dimensions, text and parts list, `soma drawing build` writes PDF and DXF to `output/drawings/`, all sheets together to `output/drawings.pdf`, and an image the agent uses to check its result. Long parts can be drawn broken, sections also with a stepped section line. Dimensions are always measured on the model, a check reports text overlapping edges, dimensions and parts list, entries too long for the title block, dimensions next to edges and typed numbers. Plus the skill "Technical drawings" with the rules according to ISO.
- Skill "Parametric models", always on for new models: the agent first decides what determines the size and what stays fixed when changing it, exposes a few independent values as parameters, derives the rest from them and test-builds the model at the limits of each range. The maximum number of parameters and the extent of this check are configurable.

### Changed

- Models are saved as a `.soma` file instead of `.zip`. The app still opens ZIP files. A model from a ZIP is saved as `.soma` next to it on the next save, the ZIP stays. If you need the whole model as a ZIP, you find "Everything as ZIP" in the export menu.
- The file tree shows the copies of the skills from `.soma/skills/` as their own group "Skills", collapsed and read-only. They are still switched on and off in the "Skills" panel.
- Every row in the "Parameters" panel shows the range the agent set without expanding ("30–200 mm", "3 options"), red when the value is outside.
- Smaller ZIP on save: images and videos from `renders/` are no longer included, and the version history is packed first, so similar versions of the model take hardly any extra space. For the engine model the history shrinks from 81 to 35 MB.

### Fixed

- In the editor the header of a skill (between two `---`) appeared bold like a heading. It now shows dimmed as its own block.
- Bold text in the terminal (for example the agent's headings) looked shaky, round letters sat one pixel lower than straight ones. The app now brings the real bold face of the terminal font instead of having bold synthesized.
- Skills and other Markdown files with a header between two `---` (front matter) showed this header as a huge heading in the document view. It now shows small as source text at the top.
- After changing a parameter, `soma anim` and `soma render --result` still considered animations and results up to date. Now `parameters.json` counts as part of the model, as in the app.

## [0.2.0] - 2026-10-08

Parameters for the user, the app in English, start on the start page and the license.

### Added

- The app starts on the start page. A new model that still matches the template and was never saved disappears when you leave it. Other models can be removed on the start page, the working folder goes to the recycle bin.
- README in English with images for the start page of the repository, plus this changelog.
- License: GPL-3.0 or later, text in `LICENSE`. Users' models are exempt from it (`MODEL-EXCEPTION.md`).
- Parameters: with `param()` the agent exposes single values, for example dimensions, counts, options or an angle. In the new "Parameters" panel you change them yourself, the model rebuilds. Your values are stored in `parameters.json`, the agent's value stays in the code, and every field can be reset to it. Values outside the range are reported and built anyway. The template for new models has four parameters.

### Changed

- The app is now in English: interface, messages, output and error messages of `soma`, skills and the notes to the agent. Numbers use a decimal point. Older models open as before.

## [0.1.0] - 2026-10-08

First numbered version. It sums up the state of the prototype.

### Added

- Desktop app with a terminal next to the 3D viewer. The agent is your choice (Claude Code, OpenCode, Codex, Gemini CLI …), the app detects common agents and starts them.
- Models as Python code with CadQuery (`model.py`, `parts/`), helper library `soma` with `add_part`, groups and roles, STEP import of single parts and whole assemblies.
- Build on every change (can be turned off), errors with file and line, a prewarmed Python process, opening without rebuilding.
- Viewer with selection and jump to the code, view cube, pivot point, part tree with groups, transparency and isolation.
- Measuring on the exact geometry: faces, edges, distances, hole spacing.
- Section and exploded view with disassembly analysis, step-by-step playback.
- Handing over to the agent: selection, measurements, section and markup (drawing on the view) as text or image into the terminal.
- Editor for code and Markdown, PDF view with quoting to the agent.
- Model as a ZIP file with Git history, timeline with preview and restore, saving only explicitly.
- Skills: 15 bundled rule sets (3D printing, CNC, sheet metal, tolerances, strength with FEM …), per model off, on demand or always, with settings.
- Standard parts according to ISO and DIN with matching holes, countersinks and nut traps (`soma.fasteners`).
- Animations in Python, analyses (overhang, wall thickness, clearance, strength with FEM), images and videos via `soma render`.
- Export to STEP, STL, 3MF, glTF, DXF, SVG and other formats.
- Extra packages: `pip install` in the terminal goes into a small environment per model, `requirements.txt` travels with the model, on another computer the app reinstalls the packages.
- Version number on the start page, on the logo and in `project.json`.

[Unreleased]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v0.11.0...v1.0.0
[0.11.0]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v0.10.2...v0.11.0
[0.10.2]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v0.10.1...v0.10.2
[0.10.1]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v0.7.2...v0.8.0
[0.7.2]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v0.7.1...v0.7.2
[0.7.1]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v0.6.2...v0.7.0
[0.6.2]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v0.6.1...v0.6.2
[0.6.1]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v0.4.1...v0.5.0
[0.4.1]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Kai-Jungsthoefel/SOMA/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Kai-Jungsthoefel/SOMA/releases/tag/v0.1.0
