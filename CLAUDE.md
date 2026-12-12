# CLAUDE.md

Instructions for Claude Code when developing SOMA (*Solid Object Modeling with Agents*). Not to be confused with `app/resources/template/CLAUDE.md`, the template for user projects.

## What it is about

A desktop app (Electron, TypeScript) in which a user designs 3D models in CadQuery together with a CLI agent of their choice (Claude Code, OpenCode …). We do **not build our own harness**. The app provides the terminal, 3D viewer, the project format `.soma` (a ZIP with Git, E79) and the Python helper library `soma`.

### Working documents (local only, E88)

`PLAN.md`, `DECISIONS.md` and `IDEA.md` are in `.gitignore` (in the Git history up to `v0.5.0`). If they are missing, there is nothing to update.

- `PLAN.md`: current plan, phase status (section 10), open points (section 11). Takes precedence over `IDEA.md`.
- `DECISIONS.md`: decision log. `(E12)` in plan and code refers to it. New decisions of the user go as a new row at the end, old rows are never rewritten.
- `IDEA.md`: original idea, stays unchanged.

## Structure

Details in `app/README.md`.

**`app/`** Electron app
- `src/main/` main process. Host: `platform.ts` (the port to the host: Electron or the web server), `electron-platform.ts`, `commands.ts` (all requests of the renderer as one table, registered by the host), `core.ts` (start and end for every host), `main.ts` (Electron window and IPC). Projects: `projects.ts` (save, open, history, export), `git.ts`, `zip.ts`, `workspace.ts`, `folders.ts` ("Open folder", a folder of the user as the model, E103), `files.ts`, `watcher.ts`, `components.ts` (other models inside this one, through `soma component`), `openlock.ts` (one model in one window: several SOMA windows are separate processes, main.ts starts one with `--soma-window`). Building and display: `build.ts` (prewarmed Python process), `previews.ts` (previews of versions and STEP files from the project), `measure.ts`, `dxf.ts` (E80), `drawings.ts` (document "Drawings", E97), `render.ts` + `bridge.ts` (`soma render`, and the connection files for external agents), `external.ts` (requests of agents outside SOMA through `soma mcp`, E113; main.ts starts their windows headless with `--soma-headless`), `animations.ts`. Agent and skills: `terminals.ts`, `agents.ts`, `somaai.ts` (SOMA AI: the built-in agent, pi in RPC mode with a permission extension and pi-web-search, one process per open model), `somaaiauth.ts` (its sign-in), `voice.ts` + `voiceworker.ts` (voice input for SOMA AI: sherpa-onnx in a worker process, the speech model downloaded on the first use), `skills.ts`, `skilllibrary.ts` (own skills, E78). Environment: `packages.ts` (project environment, E67), `params.ts` (parameter panel, E74). App: `log.ts` (log file `logs/soma.log` in the app data, also catches `console.*`), `settings.ts`, `storage.ts`, `about.ts` (E81), `updates.ts` (new version on GitHub, E98), `help.ts` (E83), `dialogs.ts`.
- `src/preload/` the only bridge to the renderer: `createSomaApi` (`src/shared/api.ts`) on Electron's IPC.
- `src/renderer/` interface, wired up in `main.ts`. Viewer: `viewer.ts`, `viewcube.ts`, `tree.ts` (structure tree, E82), tools `sectiontool.ts`, `explodetool.ts`, `measuretool.ts`, `markup.ts`. Panels: `code.ts`, `pdfview.ts`, `dxfview.ts`, `drawings.ts` + `drawlink.ts` (document "Drawings" and its link to 3D, E97), `markdown.ts`, `filetree.ts`, `versions.ts`, `fileview.ts` (STEP file from the project in the viewer), `terminals.ts`, `chat.ts` (SOMA AI's chat), `voice.ts` (its microphone button, setup and recording), `aiparts.ts` (its key form and model menu, also in Settings), `params.ts`, `skills.ts`, `help.ts`, `settings.ts` + `settingspages.ts` + `aisettings.ts` (tab SOMA AI), `tutorial.ts` (guided tour, E94), `compact.ts` (narrow windows such as phones: one view at a time with a tab bar). Animation and analysis: `animtool.ts`, `animpanel.ts`, `animdata.ts`, `overlay.ts`, `resulttool.ts`, `resultview.ts`, `analysispanel.ts`, `videoview.ts`. Render window: `render.ts`/`render.html`. General: `ui.ts`, `icons.ts`, `busy.ts`, `shortcuts.ts`, `style.css`.
- `src/shared/` `types.ts` (IPC contract), `api.ts` (`window.soma` on a transport), `somaai.ts` (SOMA AI's providers and recommended models), `voice.ts` (speech model and languages), `settings.ts` (defaults, validation, mouse bindings, E81), `units.ts` (mm or inches in the viewer, calculations and units in number fields, E111), `editable.ts`, `help.ts`, `skillname.ts`, `version.ts`.
- `resources/` `template/` (template for user projects incl. `AGENTS.md`), `somaai/` (SOMA AI: addition to pi's system prompt, SOMA's pi extension with `ask_user`, `web_fetch` (`webfetch.ts`) and `part_library` (`partlib.ts`, open CAD libraries on GitHub), the sign-in with ChatGPT and GitHub Copilot, lists of models and conversations from pi's SDK, pi's license), `skills/` (bundled skills, among them `soma-app.md` as the user guide for help and agent, E83), `skill-history.br` (their past versions from `scripts/skill-history.mjs`: opening a model updates skill copies nobody changed), `help/` (images of the guide), `icon.*` (generated with `scripts/make-icon.py`).
- `test/` test suites, CDP client, screenshots. `SOMA_TEST_EXE` runs them against a packaged app.
- `electron-builder.config.cjs` installation packages, `build-resources/` large icon for them. CI for all three systems in `.github/workflows/dist.yml`, checks for pull requests and pushes in `checks.yml`.

**`python/soma/`** helper library and CLI
- API: `add_part` (with `group=`, `role=`), `param` (`params.py`, E74), `import_step`, `import_assembly` (STEP files without an assembly via `stepimport.py`, FreeCAD files `.FCStd` without FreeCAD via `fcstd.py`: the stored BREP shapes of the visible objects, also for the viewer and `soma fcstd info|convert`), `component`, `anchor`, `place` (`components.py`: other SOMA models in `components/`, linked or copied, run in their own folder with their own modules and parameters, placed by named anchors, discussion #21; the anchor math is shared with `cqruntime.py`), standard parts in `fasteners.py` (dimension tables from bd_warehouse in `data/fasteners/`). Plain CadQuery scripts (E100): compatibility mode for `show_object`, `ocp_vscode` and `result` in `cqcompat.py`.
- Build output: `build.py` writes STEP, the viewer's GLB and `model.map.json`; large models are meshed in worker processes (`parmesh.py`, issue #16), with a mesh tolerance per part (`mesh_tolerances`).
- Mesh exports (3MF, AMF, STL, OBJ, GLB, GLTF): `meshexport.py`, one closed mesh per body with shared vertices (slicers need it), options for units, up axis and detail (game engines, glTF defaults to m and Y up). Mesh files from the project in the viewer: `meshview.py` (readers for STL, 3MF, AMF, OBJ, via `soma glb`).
- CadQuery in and out (E100): `soma cadquery export|import` (`cqexport.py`), the block in exported scripts comes from `cqruntime.py`. `cqruntime.py` and `fasteners.py` are also under Apache 2.0 (E101), they must run without soma.
- External agents (E113): `soma mcp` (`mcp.py`, MCP over stdio, by hand without the `mcp` package), `bridge.py` finds the SOMA windows through `bridges/<pid>.json` in the app data and starts SOMA from `launch.json`, headless (without a window) until show. `soma app` offers the same tools as commands.
- CLI: `soma build`, `component` (add, list, update, unlink, relink, remove), `export`, `fcstd`, `glb`, `serve` (measuring service, `measure.py`), `mcp` and `app` (external agents), `anim` (`anim.py`, `animrun.py`), `analyze` (`analysis.py`, FEM in `fem.py`, CalculiX via `ccx.py`, E84), `drawing` (`drawing.py`, `drawrun.py`, E76), `dxfview` (E80), `render` (via the app, opens the model headless when no window has it), `env` (`env.py`, `.soma/env` and `requirements.txt`, E67).
- `python/scripts/`: `setup_env.ps1` (development environment from `python/requirements-base.txt`), `fetch_ccx.py` (CalculiX), `build_runtime.py` (standalone base environment for the installation packages).

**`web/`** SOMA in the browser (`web/README.md`): a Node server hosts the main process of `app/` (platform port `web/server/platform.ts`, WebSocket instead of IPC), the page runs the renderer of `app/`. `server/` (`main.ts`, `tabs.ts` one tab with the session, `http.ts` token and cookie, `files.ts` uploads and downloads, `render.ts` render frames in the tab), `client/` (`transport.ts`, `webui.ts` connection and session, `files.ts` file dialogs, `renderframe.ts` + `render.ts` render frames and the render page), `shared/` (`codec.ts` binary messages, `protocol.ts`, `files.ts`), `test/` (unit, server and browser tests, also in CI on Linux, `harness-web.mjs`: the suites of `app/test/` against the web with `SOMA_TEST_TARGET=web`).

**`design/`** UI drafts, local only (in `.gitignore`, in the Git history up to `v0.8.0`), open in a browser, arrow keys to page
- `startseite-entwurf.html` (implemented): start page with Recent first, New model and Open next to the title, compact agents, update label next to the version.
- `ui-entwurf-2.html` "Aufgeräumt" (E62): reference for layout, colors and texts. Image 6 is the parameter panel (E74).
- `strukturbaum-entwurf.html` (E82, implemented): structure tree, Analysis and Animation tabs, analysis report. Replaces the Parts tab and the switch at the top left in draft 2.
- `ui-entwurf.html` (E38): first draft, colors and building blocks still apply, the layout no longer does.

**`docs/`** `images/` for the README, `phase0-ergebnisse.md` (finished prototype, code in the Git history up to `v0.5.0`).

**Root:** `README.md`, `README.zh-CN.md` (AI translation, linked at the top of the README), `CHANGELOG.md`, `LICENSE`, `MODEL-EXCEPTION.md`, `THIRD_PARTY_NOTICES.md` (licenses of bundled components, shipped with the packages), `SECURITY.md`, `CONTRIBUTING.md` (issues and pull requests). Issue templates in `.github/ISSUE_TEMPLATE/`, pull request template in `.github/pull_request_template.md`.

## Commands

```
# once: Python environment under %LOCALAPPDATA%\soma-dev\venv with soma, fetches CalculiX into venv/ccx
powershell -File python/scripts/setup_env.ps1

# app (in app/)
npm install
npm start                            # builds and starts
npm run typecheck
npm test                             # builds, then all suites except animation and fem in parallel via test/run-all.mjs
npm run test:all                     # all suites including the slow animation and fem
node test/run-all.mjs smoke editor   # single suites in parallel, after npm run build
npm run test:unit                    # without build, checks the version number among other things
npm run help:shots                   # regenerate the images of the user guide
npm run dist                         # installation package for this system, run build_runtime.py first (app/README.md)

# web version (in web/, needs npm install in app/ too)
npm install
npm start                            # builds and starts the server, prints the address with the token
npm test                             # builds, unit and server tests
SOMA_TEST_TARGET=web node ../app/test/run-all.mjs   # the suites of the desktop app against the web (after npm run build)

# soma directly
"$LOCALAPPDATA/soma-dev/venv/Scripts/soma.exe" build --project <folder>
```

## Code principles

- **Robustness:** working folder and agent are not trustworthy. Every convention needs a fallback, errors are detected and explained instead of crashing.
- **Report instead of repair (E28):** no automatic repairs and no repair buttons without asking the user.
- **Never silently overwrite or delete:** whatever is replaced goes into a backup (e.g. `workspace-backups/`).
- **Git in user projects only forward (E35):** new commits, no reset, checkout, rebase or branch. Writing Git calls go through `GitRepo` one after another.
- **Renderer without Node access:** everything via `window.soma` (`src/shared/api.ts`, typed in `src/shared/types.ts`). **Main process without Electron outside `main.ts` and `electron-platform.ts`:** the rest reaches the host through `platform.ts`, so the web version (`web/`) runs the same code. File access only via `resolveInside`. Text from the project never via `innerHTML`.
- **STEP names ASCII only** (`ascii_name`), display names are in `model.map.json`. `output/` does not count as an unsaved change (STEP files are not byte-stable).
- **Full version first (E37):** in the prototype, first complete and working, no early optimization.
- Comments explain the why, in the style of the surrounding code.

### Language (E73, E89)

- **English:** everything users, contributors or the agent see: interface, messages, dialogs, output and errors of `soma`, docstrings of the public API, skills including their header, handover notes to the agent, `AGENTS.md` and `model.py` of the template. Also all public documents in the repo: `README.md`, `CHANGELOG.md`, this `CLAUDE.md`, `THIRD_PARTY_NOTICES.md`, `SECURITY.md`, issue templates, release texts. Numbers with a decimal point.
- **Everything new is English too (since November 2026):** code comments, commit and tag messages, test descriptions, internal docs (`app/README.md`, `docs/phase0-ergebnisse.md`, the local working documents). Older code and docs still have German text: it stays, no bulk translation.
- What the app recognizes from older projects (commit subjects, trailers) it also recognizes in the old German form.
- `README.md` in the root is the start page on GitHub (E70): plain and short, no emojis, images in `docs/images/`. `README.zh-CN.md` is an AI translation of it, marked as such at the top: when the README changes, update the translation too.

### Interface

- Colors with a fixed meaning: orange for action and selection, violet for preview, green/yellow/red for status. Tokens at the top of `style.css`.
- Icons only via `icons.ts`, no emoji.
- Menu entries that tests or shortcuts need are fixed in `index.html`.

## Tests

- After changes run `npm run typecheck` and `npm test`. Also run `node test/run-all.mjs animation fem` (after `npm run build`) when animations, analysis, FEM, the render window or their Python side change, and `npm run test:all` before a version bump. The npm scripts build first, `node test/*.mjs` without a build tests stale `dist/` files.
- The suites start the real app. Windows stay invisible (`SOMA_HIDDEN=1`), otherwise they flash up for the user. Invisible windows do not repaint: for screenshots use `SMOKE_VISIBLE=offscreen`, for UI changes also `SMOKE_SHOTS=1`, and look at the images in `app/test/shots/`.
- **User guide (E83):** when the interface changes, run `npm run help:shots`, look at the images in `app/resources/help/` and update `app/resources/skills/soma-app.md`. Crops and numbers are in `app/test/helpshots-spec.mjs`, the labels there and under the images must match.
- Changes to the main process, `platform.ts` or the renderer can break the web version: `npm test` in `web/` (CI runs it on Linux).
- Answer native dialogs via `app.answers([...])` (`src/main/dialogs.ts`).
- Control via our own CDP client (`test/cdp.mjs`). puppeteer-core does not work with Electron 44 (`Input.dispatchMouseEvent` and `Page.captureScreenshot` hang in invisible windows).
- Redirect long runs to a file instead of piping through `grep` (buffering hides hangs).
- Locally only Windows is tested. Say so when reporting.

## Development on Windows

- **Network drives:** Electron's sandboxed processes do not start there (black window, `launch-failed` code 18). Electron therefore runs from a local copy (`app/scripts/electron-local.mjs`), never start `node_modules/electron/dist/electron.exe` directly. The Python environment is local for the same reason.
- **Proxy:** Node downloads (Electron binary, dugite) need `NODE_USE_ENV_PROXY=1`.
- **Ports:** single tests without `SOMA_TEST_PORT` use 9333, `run-all.mjs` picks free ports. With several sessions at once each needs its own ports.
- **Processes:** only end them selectively (repo path or `soma-dev` in the command line), never all `electron.exe` or `node.exe` across the board.
- **Short names** (`NAME~1`) in temp paths: do not compare paths as strings.

## Pitfalls

- Do not write files with backslash escapes (`\n` in strings) via a Bash heredoc, the escapes turn into real line breaks. Use the Edit or Write tool.
- Python patches: `pathlib.Path.write_text(..., newline="\n")` instead of `open(..., "w")` (otherwise CRLF), guard every replacement with `assert s.count(old) == 1`.
- Line endings: `.gitattributes` checks out all text files with LF, even with `core.autocrlf=true`. Template and skills go into user projects that way, tests compare with `\n`.
- Pin CadQuery exactly: cadquery 2.8.0 needs `cadquery-ocp<8` and `multimethod<2`.
- `dugite` stays external in the esbuild bundle (its Git path is relative to the package).

## Docs and way of working

- Answer the maintainer in German in the chat, contributors in their own language. Everything written into the repo is English (see Language). If a decision is really theirs, ask a single question. What I decide without asking goes into `PLAN.md` under "Noch nicht ausdrücklich bestätigt".
- After a step, update:
  - `PLAN.md`: phase status, open points, risks.
  - `app/README.md` when commands or structure change, and the structure here.
  - `CHANGELOG.md`: what the user notices, briefly under "Unreleased", in English (E70, E89).
  - `README.md` only for big new features.
  - `THIRD_PARTY_NOTICES.md` when a bundled component is added, removed or changes its license.
- Commits only on request, split by topic (e.g. `python/`, `app/`, docs), with an English message. Pull requests from contributors are squash-merged.
- **Version number (E68):** major.minor.bugfix, one for app and `soma`, in `app/package.json` and `python/soma/__init__.py` (change both the same, `npm run test:unit` checks it). Bump only on request: bugfix for fixes, minor for new features, major for breaks with older models or agent instructions. "Unreleased" in the changelog then becomes the new version with date, plus an annotated tag `vX.Y.Z`.
