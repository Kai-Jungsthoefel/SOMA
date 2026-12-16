# SOMA

**Solid Object Modeling with Agents.** A desktop app for designing parametric 3D models together with an AI agent.

**[somacad.app](https://somacad.app)** · [Download](https://somacad.app/download/) · [Video tutorial](https://www.youtube.com/watch?v=9NlayaSF0Gc) · [Changelog](CHANGELOG.md) · [简体中文 (AI translation)](README.zh-CN.md)

https://github.com/user-attachments/assets/3294d1e4-1f06-477d-9770-c91f3470330d


You tell the agent what you need. It writes the model as Python code with [CadQuery](https://github.com/CadQuery/cadquery), SOMA builds it and shows the result. You look at it, measure it, point at what is wrong, and the agent changes the code.

## What is SOMA?

A CAD program where the AI does the CAD and you are the designer. SOMA brings together the three parts this needs: a workspace for the agent, with a chat or a terminal, an editor and Git for every version; a 3D viewer that rebuilds the model on every change; and instructions for the agent, with rules, skills and a command line tool.

It's vibe coding, but for CAD. Made for makers and tinkerers who need a case, a bracket or a mount for their project and don't want to spend hours in a CAD program to get it. Describe or sketch the part, check the result, export it, print it. You don't have to know CadQuery. The code is there if you want to change a dimension yourself.

SOMA brings its own agent, SOMA AI: a chat next to the model, no coding agent needed. Describe the part in your own words, by voice or with a photo of a sketch. When something is unclear, it asks, with answers to click. SOMA is free, for SOMA AI you sign in with your ChatGPT or GitHub Copilot subscription or an API key (Anthropic, OpenAI, Google Gemini, OpenRouter, OpenCode Zen or Go).

If you already use a CLI agent, it works just as well: Claude Code, OpenCode, Codex CLI, Gemini CLI or any other agent that can read files and run commands. It runs in a normal terminal inside the model folder, SOMA detects the common ones and can start them. Your subscription, your model choice and your permission settings stay yours. Either way, SOMA gives the agent a command line tool (`soma build`, `soma analyze`, `soma render` …) and an `AGENTS.md` with the rules of the project.

## Install

Download SOMA from [somacad.app/download](https://somacad.app/download/), which offers the right package for your system, or from the [releases](https://github.com/Kai-Jungsthoefel/SOMA/releases): an installer or a portable ZIP for Windows, an AppImage or tar.gz for Linux, a dmg for macOS (Apple Silicon). Python, CadQuery, Git and CalculiX are included.

- For SOMA AI you need a ChatGPT or GitHub Copilot subscription or an API key. Or use a CLI agent you have installed and logged in, for example Claude Code, OpenCode, Codex CLI or Gemini CLI
- The installed app takes over 1 GB of disk space, most of it for Python, CadQuery and OpenCascade
- The packages are not signed yet. On Windows, SmartScreen warns on the first start ("More info" > "Run anyway"). For the portable ZIP, tick "Unblock" in its Properties before extracting to avoid the warning, and extract it to a local folder. On macOS, the first start is blocked ("Apple could not verify ..."): open System Settings > Privacy & Security and click "Open Anyway" at the bottom (macOS 14 and earlier: right-click the app > Open). Or run `xattr -cr /Applications/SOMA.app` once in Terminal
- Linux needs glibc 2.31 or newer
- SOMA shows on its start page when a new version is out. Download it from the website or the releases page

## Quick start

1. Start SOMA and click **New model** on the start page. It starts from a small example, a box with a lid.
2. Sign in to SOMA AI on the right, with ChatGPT, GitHub Copilot or an API key. To use your own agent instead, start it with the **+** above the agent area, SOMA lists the agents it found on your computer.
3. Tell the agent what you need, for example *"A case for a Raspberry Pi 5 with vents in the lid, printed in PETG"*. SOMA builds the model on every change and shows it.
4. Click parts, measure, or draw on the view and send it to the agent until it fits. Then export it from the menu, for example as STL or 3MF.

The [video tutorial](https://www.youtube.com/watch?v=9NlayaSF0Gc) (7 min) shows all of this and more: drawing on the view, parameters, animation, FEM, drawings, skills and export.

Press F1 in the app for a short guide with numbered screenshots. The agent knows the same guide, so you can also just ask it how something works.

## Agent apps (Codex app, Claude Desktop)

Instead of SOMA AI or an agent in SOMA's terminal you can use a desktop agent app that works on a local folder and can run commands, for example the Codex app or Claude Code in Claude Desktop.

1. Open the model in SOMA and keep SOMA open.
2. Click the **+** above the agent area and choose **Copy path for agent app**. For a model you opened with **Open folder**, the path is simply that folder.
3. In the agent app, open this path as the project folder and tell the agent what you need.

**Send to agent** also copies its note to the clipboard: paste it into the agent app. A markup note names its picture in `.soma/feedback/`, which the agent opens itself. A chat without file access and commands does not work.

## External agents (MCP)

An agent outside SOMA can also drive SOMA itself through its MCP server: Claude Code, Codex, Cursor or any other agent that speaks MCP. It creates or opens a model, builds it, looks at it and saves it, without a SOMA window until it shows you the result, and starts SOMA when it is closed. Settings > General > External agents has the setup command for each agent, for example:

```
claude mcp add --scope user soma -- <SOMA's Python> -B -m soma mcp
```

The settings fill in the path of SOMA's Python and copy the command for you. A switch there turns external agents off. Agents without MCP and scripts use the same as commands: `soma app status|new|open|show|save|screenshot`.

## Features

- **SOMA AI built in:** a chat with an agent that designs the model, with questions to click and voice input that stays on your computer
- **Models as code:** Python with CadQuery, rebuilt on every change
- **One file per model:** a `.soma` file holds code, result and history, like a CAD file
- **Point, measure, draw:** click a part, measure exactly or sketch on the view, and send it to the agent
- **Section and explode:** cut the model open, take an assembly apart
- **Parameters:** change the values the agent made adjustable, without touching the code
- **History:** every step of the agent on a timeline, preview and restore old states
- **Components:** use another SOMA model inside this one, linked to its file or as a copy. Linked ones show when the original changed and update with one click
- **Standard parts and STEP import:** screws, nuts, washers and heat-set inserts from dimension tables, purchased parts as STEP
- **Skills:** rule sets for the agent, such as 3D printing, CNC, laser cutting, sheet metal and tolerances, switched on per model. Edit them or add your own
- **Analysis:** overhangs, wall thickness, and strength with FEM (CalculiX)
- **Animation:** motion described in Python, played in the viewer or rendered to video
- **Export:** STEP, STL, 3MF, DXF and more, technical drawings as PDF
- **Plain CadQuery in and out:** start from an existing CadQuery script, export the model as a script for CQ-editor or VS Code
- **Your own folder:** open an existing folder, for example a Git repository, and use SOMA there. Agent apps such as Claude Desktop or the Codex app can work on a model too

## Screenshots

**Explode:** take your assembly apart. SOMA works out in which direction each part comes off.

![Exploded view of the rover](docs/images/explode.png)

**Animate:** bring your models to life. Animations are created by your agent and rendered to video.

![Animation of a Strandbeest with its steps and the playback bar](docs/images/animation.png)

**Draw:** technical drawings from the model. The agent writes them in Python, with views, sections and dimensions measured on the model, as PDF and DXF.

![Technical drawing of a wardrobe next to the 3D model](docs/images/drawing.png)

Look at more examples in 3D on [somacad.app](https://somacad.app/#models): a CNC router, a parametric organizer, a walking robot dog and a shelf with FEM.

## Status

Version 1.0. The current version is on the [releases](https://github.com/Kai-Jungsthoefel/SOMA/releases) page, changes are in [CHANGELOG.md](CHANGELOG.md).

- Developed and mainly tested on Windows. The packages also run on Linux (Kubuntu) and macOS (Apple Silicon), but have seen much less use there
- Mostly tested with SOMA AI signed in with ChatGPT, and with Claude Code and Claude Opus 5.5, with very good results. Other agents and models work too
- Models made with SOMA 1.0 keep working in later versions. Changes that break file formats or the `soma` API only come with a new major version

> **Note:** SOMA itself is vibe coded. Most of the code was written by coding agents (mainly Claude Code) under human direction and review. It has tests, but expect rough edges.

## Feedback

Bug reports, ideas and experiences with different agents are very welcome as [issues](https://github.com/Kai-Jungsthoefel/SOMA/issues/new/choose). Pull requests are welcome too, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Running from source

For development. The setup script is for Windows only. Requirements: Windows, Node.js 22, Python 3.12 and [uv](https://github.com/astral-sh/uv).

```
powershell -File python/scripts/setup_env.ps1
cd app
npm install
npm start
```

More in [app/README.md](app/README.md).

## License

SOMA is free software under the [GNU General Public License v3.0](LICENSE) or any later version. You can use, change and share it. If you distribute a changed version, its source code has to be open under the same license.

What you design with SOMA is yours. The [SOMA Model Exception](MODEL-EXCEPTION.md) lets you license your model files under any terms you like, even though they import `soma`. Exported files like STEP or STL are not affected by the GPL at all. The compatibility code that "As CadQuery script" puts into an exported script is also available under the Apache License 2.0.

Third-party components keep their own licenses, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).


[![As seen on Open Source Alternatives](https://www.opensourcealternatives.to/badge-osa.svg)](https://www.opensourcealternatives.to)
