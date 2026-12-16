# SOMA in the browser

**Experimental.** The desktop app stays the main product. The web version becomes a regular feature once it has proven
itself in practice; until then, expect rough edges and changes.

The web version of SOMA. The browser tab is the window, a Node server is the main process. Both run the code of the
desktop app in `app/` unchanged: the renderer (`app/src/renderer`), the main process (`app/src/main`) and the Python
library `soma`. Only what Electron did is replaced. Projects are the same `.soma` models.

## Decisions

- **One user per server.** Each user gets their own server, typically their own container (as a Coder workspace). The
  server runs Python code of models, terminals and agents with the rights of its user, like the desktop app does on the
  user's computer. Isolation between users is the container's job, not the server's.
- **Ports instead of Electron.** `app/src/main/platform.ts` is the interface to the host. Electron implements it in
  `app/src/main/electron-platform.ts`, this server in `web/server/platform.ts`. The commands of the user interface are one
  table (`app/src/main/commands.ts`), registered on Electron's IPC (`main.ts`) or on the WebSocket here. The renderer gets
  `window.soma` from `createSomaApi` (`app/src/shared/api.ts`) on top of a transport: IPC in `preload.ts`, a WebSocket in
  `web/client/transport.ts`. A new command in the desktop app therefore works here without changes in `web/`.
- **In `web/` of the same repository**, so the web version follows the desktop app with every change.
- **Node without a framework:** `node:http` and `ws`, built with the esbuild of `app/` (`app/esbuild.config.mjs`).
- **Projects live on the server.** The browser uploads files into it and downloads models and exports.
- **One tab at a time.** The tab that connects last has the session, the other one shows that SOMA is open elsewhere.
  The open model, running builds and terminals stay on the server when the tab closes or reloads.
- **Large messages over HTTP.** A message over 1 MB (the model's GLB, a render job) does not go over the WebSocket: the
  page fetches it and handles it in its place, so one large send cannot block or cut the connection.
- **Heartbeat.** The server pings each tab every 20 s, and both sides drop a connection that stays silent: one that went
  half-open (a laptop that slept, a changed network) is noticed within a minute. Events to the page are numbered and kept
  until the page confirms them, so a page that reconnects gets what it missed, also what went into the dead connection.
- **Images and videos (`soma render`) are rendered in the user's tab**, with its GPU, not on the server: a hidden frame
  with the render page of the desktop app. Without an open tab `soma render` says so. A tab in the background may be
  slowed down by the browser; a long video is best made with the tab in front. Videos are H.264 where the browser can
  encode it, otherwise VP9 (as on the desktop).

## Commands

```
cd web
npm install
npm start                  # builds and starts the server, prints the address with the token
npm run build              # only builds (dist/)
npm run typecheck
npm run test:unit
npm test                   # builds, then unit, server and browser tests (Chromium from Playwright's cache)
```

`app/` needs `npm install` too, the server uses its packages (`node-pty`, `dugite`, the renderer's libraries). The
browser tests need Playwright's Chromium once (`npx playwright-core install chromium-headless-shell`) and build models:
`SOMA_PYTHON` names the Python with `soma` and CadQuery. CI runs `npm test` on Linux (`.github/workflows/checks.yml`).

## Not in the web version

What needs windows of the desktop app or the user's own computer:

- **External agents** (`soma mcp`, `soma app`): they open, show and save models in SOMA windows. The server refuses
  them with a message. Agents in the terminals of the page work as on the desktop, `soma render` included.
- **A second window**: "Open the original" of a linked component says so instead.
- **Opening a `.soma` file by double-click**, and software rendering after a failed WebGL start (the browser decides
  about WebGL).

## Files

The models live on the server. What the desktop does with a dialog of the system, the page does with its own:

- **Open** (a model, a CadQuery script, files to import, skills): upload from this computer, or choose a file on the
  server. A model opened from an upload saves back as a download: each Ctrl+S downloads the model again.
- **Save** (Save as, exports): download to this computer, or a place on the server (with a question before replacing).
  Exports of all parts download as one ZIP.
- **Open folder** (a folder as the model, E103): a folder on the server.
- **Show in folder / open with another program**: the file is downloaded.
- Dropping files from the computer into the window uploads them (folders: as a ZIP or through Import).

## Container

`web/Dockerfile` builds an image with the server, Python 3.12 with CadQuery and `soma` (pinned as
`python/requirements-base.txt`) and CalculiX, from the root of the repository:

```
docker build -f web/Dockerfile -t soma-web .
docker run -p 5173:5173 -v soma-data:/home/node soma-web     # the log names the address with the token
```

Everything of the user is in `/home/node` (models, settings, sign-ins of agents): keep it on a volume. Agents such as
Claude Code are not part of the image; install them in the container (`npm install -g …` in a terminal of SOMA goes to
`/home/node/.npm-global`, on the volume) or build an image of your own on top. The image listens on all addresses and
asks for the token: `SOMA_WEB_AUTH=proxy` is only for a proxy in the same container or network namespace, with
`SOMA_WEB_HOST=127.0.0.1` and `SOMA_WEB_ORIGINS` set.

## Access and the token

- **Plain HTTP.** The server has no TLS of its own. Anything beyond localhost belongs behind an HTTPS proxy (Coder does
  that); otherwise the token and the cookie travel unencrypted. Behind a proxy that sends `X-Forwarded-Proto: https`
  the cookie is marked `Secure`.
- **The cookie does not expire.** The server accepts it as long as the token stays the same. It carries no expiry, so
  the browser drops it when it ends its session (browsers that restore sessions keep it).
- **Changing the token:** delete `<app data>/web-token` (a new one is made) or set `SOMA_WEB_TOKEN`, then restart the
  server. Old links and cookies stop working, and every browser needs the new link once.

## Configuration (environment)

| Variable | Default | Meaning |
|---|---|---|
| `SOMA_WEB_HOST` | `127.0.0.1` | Address to listen on |
| `SOMA_WEB_PORT` | `5173` | Port |
| `SOMA_WEB_TOKEN` | random, kept in `<app data>/web-token` | Token for the first visit: `http://host:port/?token=…`. The server exchanges it for a cookie |
| `SOMA_WEB_AUTH` | `token` | `proxy`: a proxy in front authenticates (only with `SOMA_WEB_HOST` on localhost) |
| `SOMA_WEB_BASE` | `/` | Path prefix a proxy keeps in front of every request (Coder's path-based apps); not needed when the proxy removes it |
| `SOMA_WEB_ORIGINS` | | Further origins allowed for the WebSocket, comma separated |
| `SOMA_WEB_FILES` | home folder | Folder on the server the file dialogs show (open, save, open folder); nothing outside it, links included |
| `SOMA_USER_DATA` | `~/.soma-web` | App data: models, settings, logs |
| `SOMA_WEB_PING_MS` | `20000` | How often the server pings each tab (tests make it short) |
| `SOMA_PYTHON` | `python3` in `PATH` | Python with `soma` and CadQuery (as for the desktop app) |

## Structure

- `server/main.ts`: start, HTTP (`http.ts`: token, cookie, origin check, static files), WebSocket, the command table.
- `server/tabs.ts`: the connected tab, reconnecting the same page, taking over by another tab.
- `server/platform.ts`: the host for `app/src/main` (dialogs, clipboard, links, recycle bin, render page).
- `server/files.ts`: uploads (`<app data>/uploads/`), the download area (`<app data>/downloads/`: what a request
  writes there goes to the browser, again after each change), download links as copies, the folders for the dialogs.
- `client/files.ts`: the file dialogs in the page: upload or a file on the server, download or a place on the server.
- `client/main.ts`: `window.soma` on the WebSocket, then the renderer of the desktop app. `client/webui.ts`: what only
  the web version shows (connection lost, session taken over).
- `shared/codec.ts`: messages as binary frames, keeps what Electron's IPC keeps (ArrayBuffer, typed arrays, `undefined`).
- `shared/protocol.ts`: the messages. `shared/files.ts`: the answers of the file dialogs, checked on the server.
- `bin/soma-web.cjs`: starts `dist/server.js` with the packages of `app/`.
- `test/`: unit tests (`unit.test.mts`), the built server over HTTP and WebSocket (`server.test.mts`), the page in
  Chromium (`browser.test.mts`: file dialogs, dropped files, lost connection, second tab, Alt shortcuts, closing), and
  `harness-web.mjs`: the suites of the desktop app against the web, `SOMA_TEST_TARGET=web node test/run-all.mjs` in `app/`.
- `Dockerfile`: the image (one container per user).
