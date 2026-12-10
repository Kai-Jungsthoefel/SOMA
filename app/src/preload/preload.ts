import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { SomaApi } from '../shared/types';

/** Schmale, feste Schnittstelle zwischen Renderer und Hauptprozess. Der Renderer hat keinen Node-Zugriff. */
const api: SomaApi = {
  testMode: process.env.SOMA_TEST === '1',
  startsHome: process.env.SOMA_TEST !== '1' || process.env.SOMA_TEST_START === 'home',
  project: {
    current: () => ipcRenderer.invoke('project:current'),
    create: (kind) => ipcRenderer.invoke('project:create', kind),
    list: () => ipcRenderer.invoke('project:list'),
    open: (id) => ipcRenderer.invoke('project:open', id),
    openFile: (file) => ipcRenderer.invoke('project:openFile', file),
    onOpenFile: (cb) => { ipcRenderer.on('app:openFile', (_e, f) => cb(String(f))); },
    onChanged: (cb) => { ipcRenderer.on('project:changed', (_e, p) => cb(p)); },
    saveState: () => ipcRenderer.invoke('project:saveState'),
    save: (move) => ipcRenderer.invoke('project:save', move),
    openZip: () => ipcRenderer.invoke('project:openZip'),
    openFolder: () => ipcRenderer.invoke('project:openFolder'),
    makeCopy: (hash) => ipcRenderer.invoke('project:makeCopy', hash),
    exportZip: () => ipcRenderer.invoke('project:exportZip'),
    createFromCadQuery: () => ipcRenderer.invoke('project:createFromCadQuery'),
    onStep: (cb) => { ipcRenderer.on('project:step', (_e, s) => cb(s)); },
    exportCadQuery: () => ipcRenderer.invoke('project:exportCadQuery'),
    onSaveState: (cb) => { ipcRenderer.on('save:state', (_e, st) => cb(st)); },
    reveal: (workspace) => ipcRenderer.invoke('project:reveal', workspace),
    copyPath: () => ipcRenderer.invoke('project:copyPath'),
    setThumb: (dataUrl) => ipcRenderer.invoke('project:setThumb', dataUrl),
    thumb: (id) => ipcRenderer.invoke('project:thumb', id),
    revealEntry: (id) => ipcRenderer.invoke('project:revealEntry', id),
    remove: (id) => ipcRenderer.invoke('project:remove', id),
    viewFile: (rel) => ipcRenderer.invoke('project:viewFile', rel),
  },
  versions: {
    log: () => ipcRenderer.invoke('versions:log'),
    preview: (hash) => ipcRenderer.invoke('versions:preview', hash),
    cancelPreview: () => ipcRenderer.invoke('versions:cancelPreview'),
    restore: (hash) => ipcRenderer.invoke('versions:restore', hash),
    onChanged: (cb) => { ipcRenderer.on('versions:changed', () => cb()); },
  },
  build: {
    run: () => ipcRenderer.invoke('build:run'),
    cancel: () => ipcRenderer.invoke('build:cancel'),
    setAuto: (on) => ipcRenderer.invoke('build:setAuto', on),
    status: () => ipcRenderer.invoke('build:status'),
    onStatus: (cb) => { ipcRenderer.on('build:status', (_e, s) => cb(s)); },
    export: (format, part, mesh) => ipcRenderer.invoke('build:export', format, part, mesh ?? null),
    exportAssembly: () => ipcRenderer.invoke('build:exportAssembly'),
  },
  fs: {
    list: () => ipcRenderer.invoke('fs:list'),
    readText: (rel) => ipcRenderer.invoke('fs:readText', rel),
    readBinary: (rel) => ipcRenderer.invoke('fs:readBinary', rel),
    onChanged: (cb) => { ipcRenderer.on('fs:changed', () => cb()); },
    // Der Renderer kennt keine Dateipfade. Nur die Pfade gezogener Dateien gehen an den Hauptprozess, der prüft und kopiert.
    importFiles: (files) => ipcRenderer.invoke('fs:import', files.map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
    importPick: () => ipcRenderer.invoke('fs:importPick'),
    create: (parent, name, dir) => ipcRenderer.invoke('fs:create', parent, name, dir),
    rename: (rel, name) => ipcRenderer.invoke('fs:rename', rel, name),
    trash: (rel) => ipcRenderer.invoke('fs:trash', rel),
    reveal: (rel) => ipcRenderer.invoke('fs:reveal', rel),
    openExternal: (rel) => ipcRenderer.invoke('fs:openExternal', rel),
    saveFeedback: (png) => ipcRenderer.invoke('fs:saveFeedback', png),
    writeText: (id, rel, text, base, force) => ipcRenderer.invoke('fs:writeText', id, rel, text, base, force),
    backupText: (id, rel, text) => ipcRenderer.invoke('fs:backupText', id, rel, text),
    onEditorRequest: (cb) => {
      ipcRenderer.on('editor:req', async (_e, id: number, action: 'status' | 'save' | 'discard') => ipcRenderer.send('editor:res', id, await cb(action).catch(() => null)));
    },
  },
  dxf: { view: (rel, known) => ipcRenderer.invoke('dxf:view', rel, known ?? null) },
  components: {
    list: () => ipcRenderer.invoke('components:list'),
    update: (name) => ipcRenderer.invoke('components:update', name),
    unlink: (name) => ipcRenderer.invoke('components:unlink', name),
    openOriginal: (name) => ipcRenderer.invoke('components:openOriginal', name),
    relink: (name) => ipcRenderer.invoke('components:relink', name),
  },
  term: {
    create: (opts) => ipcRenderer.invoke('term:create', opts),
    write: (id, data) => ipcRenderer.send('term:write', id, data),
    resize: (id, cols, rows) => ipcRenderer.send('term:resize', id, cols, rows),
    kill: (id) => ipcRenderer.send('term:kill', id),
    onData: (cb) => { ipcRenderer.on('term:data', (_e, id, data) => cb(id, data)); },
    onExit: (cb) => { ipcRenderer.on('term:exit', (_e, id, code) => cb(id, code)); },
  },
  agents: { detect: () => ipcRenderer.invoke('agents:detect') },
  ai: {
    status: () => ipcRenderer.invoke('ai:status'),
    start: () => ipcRenderer.invoke('ai:start'),
    command: (cmd) => ipcRenderer.invoke('ai:command', cmd),
    runTimes: () => ipcRenderer.invoke('ai:runTimes'),
    respond: (res) => ipcRenderer.send('ai:respond', res),
    stop: () => ipcRenderer.invoke('ai:stop'),
    onEvent: (cb) => { ipcRenderer.on('ai:event', (_e, ev) => cb(ev)); },
    onExit: (cb) => { ipcRenderer.on('ai:exit', (_e, ev) => cb(ev)); },
    accounts: () => ipcRenderer.invoke('ai:accounts'),
    saveKey: (provider, key) => ipcRenderer.invoke('ai:saveKey', provider, key),
    signIn: (provider) => ipcRenderer.invoke('ai:signIn', provider),
    cancelSignIn: () => ipcRenderer.invoke('ai:cancelSignIn'),
    signOut: (provider) => ipcRenderer.invoke('ai:signOut', provider),
    onSignInPage: (cb) => { ipcRenderer.on('ai:signInPage', (_e, page) => cb(page)); },
    models: () => ipcRenderer.invoke('ai:models'),
    defaultModel: () => ipcRenderer.invoke('ai:defaultModel'),
    setDefaultModel: (provider, id) => ipcRenderer.invoke('ai:setDefaultModel', provider, id),
    defaultEffort: () => ipcRenderer.invoke('ai:defaultEffort'),
    setDefaultEffort: (level) => ipcRenderer.invoke('ai:setDefaultEffort', level),
    sessions: () => ipcRenderer.invoke('ai:sessions'),
    switchSession: (id) => ipcRenderer.invoke('ai:switchSession', id),
  },
  voice: {
    status: () => ipcRenderer.invoke('voice:status'),
    check: () => ipcRenderer.invoke('voice:check'),
    install: (language) => ipcRenderer.invoke('voice:install', language),
    cancel: () => ipcRenderer.invoke('voice:cancel'),
    remove: () => ipcRenderer.invoke('voice:remove'),
    micAccess: () => ipcRenderer.invoke('voice:micAccess'),
    warm: () => ipcRenderer.send('voice:warm'),
    transcribe: (samples, sampleRate) => ipcRenderer.invoke('voice:transcribe', samples, sampleRate),
    onStatus: (cb) => { ipcRenderer.on('voice:status', (_e, s) => cb(s)); },
  },
  measure: {
    query: (source, req) => ipcRenderer.invoke('measure:query', source, req),
    start: () => ipcRenderer.invoke('measure:start'),
    prepare: (source, build) => ipcRenderer.invoke('measure:prepare', source, build),
  },
  params: {
    state: () => ipcRenderer.invoke('params:state'),
    set: (values) => ipcRenderer.invoke('params:set', values),
    resetAll: () => ipcRenderer.invoke('params:resetAll'),
  },
  help: {
    read: () => ipcRenderer.invoke('help:read'),
    image: (name) => ipcRenderer.invoke('help:image', name),
  },
  skills: {
    list: () => ipcRenderer.invoke('skills:list'),
    set: (id, mode) => ipcRenderer.invoke('skills:set', id, mode),
    configure: (id, values) => ipcRenderer.invoke('skills:configure', id, values),
    takeOver: (id) => ipcRenderer.invoke('skills:takeOver', id),
    setDefault: (id, mode) => ipcRenderer.invoke('skills:setDefault', id, mode),
  },
  library: {
    list: () => ipcRenderer.invoke('library:list'),
    read: (id) => ipcRenderer.invoke('library:read', id),
    check: (text) => ipcRenderer.invoke('library:check', text),
    save: (id, text, base) => ipcRenderer.invoke('library:save', id, text, base),
    create: (title, from) => ipcRenderer.invoke('library:create', title, from),
    remove: (id) => ipcRenderer.invoke('library:remove', id),
    import: () => ipcRenderer.invoke('library:import'),
    setDefault: (id, mode) => ipcRenderer.invoke('library:setDefault', id, mode),
    reveal: (id) => ipcRenderer.invoke('library:reveal', id),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (patch) => ipcRenderer.invoke('settings:set', patch),
  },
  storage: {
    stats: () => ipcRenderer.invoke('storage:stats'),
    open: (area) => ipcRenderer.invoke('storage:open', area),
    clearPreviews: () => ipcRenderer.invoke('storage:clearPreviews'),
  },
  gpu: {
    webglFailed: () => ipcRenderer.invoke('gpu:webglFailed'),
  },
  about: {
    info: () => ipcRenderer.invoke('about:info'),
    copy: () => ipcRenderer.invoke('about:copy'),
  },
  updates: {
    check: () => ipcRenderer.invoke('updates:check'),
  },
  anim: {
    list: () => ipcRenderer.invoke('anim:list'),
    build: (file) => ipcRenderer.invoke('anim:build', file ?? null),
    onChanged: (cb) => { ipcRenderer.on('anim:changed', () => cb()); },
  },
  drawings: {
    list: () => ipcRenderer.invoke('drawings:list'),
    build: (file) => ipcRenderer.invoke('drawings:build', file ?? null),
    export: (what, sheet) => ipcRenderer.invoke('drawings:export', what, sheet ?? null),
    onChanged: (cb) => { ipcRenderer.on('drawings:changed', () => cb()); },
  },
  results: {
    list: () => ipcRenderer.invoke('results:list'),
    rerun: (id) => ipcRenderer.invoke('results:rerun', id),
  },
  render: {
    video: (animId) => ipcRenderer.invoke('render:video', animId),
    onProgress: (cb) => { ipcRenderer.on('render:progress', (_e, f) => cb(f)); },
    onNotice: (cb) => { ipcRenderer.on('render:notice', (_e, n) => cb(n)); },
  },
  dialog: {
    choose: (o) => ipcRenderer.invoke('dialog:choose', o),
    // Erst ab hier zeigt der Hauptprozess Rückfragen in der App, vorher (oder ohne Antwort) als Dialog des Systems
    onShow: (cb) => {
      ipcRenderer.on('dialog:show', async (_e, id: number, o) => ipcRenderer.send('dialog:res', id, await cb(o).catch(() => null)));
      ipcRenderer.send('dialog:ready');
    },
  },
  openUrl: (url) => ipcRenderer.invoke('app:openUrl', url),
  copyText: (text) => ipcRenderer.invoke('app:copyText', text),
  external: {
    info: () => ipcRenderer.invoke('external:info'),
    onActivity: (cb) => { ipcRenderer.on('external:activity', (_e, what) => cb(String(what))); },
    headless: () => ipcRenderer.invoke('external:headless'),
    onShown: (cb) => { ipcRenderer.on('external:shown', () => cb()); },
  },
  // Nur im Testmodus: vorbereitete Antworten für native Dialoge
  test: process.env.SOMA_TEST === '1'
    ? {
      answers: (a) => ipcRenderer.invoke('test:answers', a), screenshot: (f, rect) => ipcRenderer.invoke('test:screenshot', f, rect), bridge: () => ipcRenderer.invoke('test:bridge'),
      close: () => ipcRenderer.invoke('test:close'), clipboard: () => ipcRenderer.invoke('test:clipboard'),
      size: (w, h) => ipcRenderer.invoke('test:size', w, h),
    }
    : undefined,
};

contextBridge.exposeInMainWorld('soma', api);
