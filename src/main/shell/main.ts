import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import {
  killTrackedProcesses, liveProcessCount, terminateTrackedProcesses, waitForProcesses,
} from '../shared/process/process-tree';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { bootstrap, beforeQuit, type BootstrapResult } from './composition-root';
import { IPC } from '../../shared/contracts/ipc-channels';
import { getStartupWindowState, trackWindowState, MIN_WIDTH, MIN_HEIGHT } from './window-state';
import { mainText } from '../shared/i18n/main-text';
import { onFileSetAside } from '../shared/persistence/safe-file';
import { navigationVerdict, strandedAppRoute } from './navigation-policy';
import { installContextMenu, pickSpellCheckerLanguages } from './context-menu';
import { claimSingleInstance } from './single-instance';

// Harden stdout/stderr against EPIPE. Electron forwards renderer console
// messages to the main process console, and several features write directly to
// process.stdout/stderr (run-logger, cli-launcher dev logs). When the launching
// pipe goes away — dev terminal closed, broken pipe under output pressure — a
// write emits EPIPE on the stream; with no 'error' listener Node escalates it to
// an uncaughtException and the whole app dies (observed crash:
// `Error: write EPIPE … at console.info … WebContents`). Swallow EPIPE here so a
// dead console pipe can never take down the app; rethrow anything else.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EPIPE') return;
    throw err;
  });
}

// WSL2's GPU stack (WSLg → Mesa → Chromium) is known to SIGSEGV the GPU
// process intermittently, taking the whole Electron app down with it.
// Disable hardware acceleration only on WSL — native Linux, Windows and
// macOS keep the GPU path. WSL_DISTRO_NAME is set by WSL2 and is undefined
// everywhere else. Must run before app.whenReady().
const isWsl = !!process.env['WSL_DISTRO_NAME'];
if (isWsl) {
  app.disableHardwareAcceleration();
}

// Log child-process crashes (GPU, renderer, utility, pluginhost) before
// Electron tears down — Crashpad doesn't reliably capture GPU process
// SIGSEGVs in WSL, so this is our breadcrumb. Use console.error so it
// shows up under ELECTRON_ENABLE_LOGGING=1.
app.on('child-process-gone', (_event, details) => {
  console.error('[child-process-gone]', JSON.stringify({
    type: details.type,
    reason: details.reason,
    exitCode: details.exitCode,
    serviceName: details.serviceName,
    name: details.name,
  }));
});

let mainWindow: BrowserWindow | null = null;
let installed: BootstrapResult | null = null;

function getMainWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

function isExternal(url: string): boolean {
  return /^(https?:|mailto:|tel:)/i.test(url);
}

function createWindow(): BrowserWindow {
  // First launch opens at 80% of the screen, centered; later launches restore
  // the last size/position the user left (see window-state.ts).
  const startup = getStartupWindowState();

  const win = new BrowserWindow({
    ...startup.bounds,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    // show:false + ready-to-show is the VS Code pattern: don't paint the
    // window until the renderer has produced its first frame, otherwise the
    // user sees an empty frameless rectangle whose drag region isn't even
    // defined yet (the -webkit-app-region CSS lives in Angular).
    show: false,
    backgroundColor: '#00000000',
    frame: false,
    titleBarStyle: 'hidden',
    // macOS-only (ignored elsewhere): keep the native traffic lights but nudge
    // them down so they centre in the 2.5rem (40px) custom titlebar. The
    // renderer reserves the left inset via --dv-safe-mac-l and paints no window
    // controls of its own on macOS.
    trafficLightPosition: { x: 16, y: 12 },
    transparent: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
      backgroundThrottling: false,
    },
  });

  // Maximize before first paint so there is no resize flash on show.
  if (startup.isMaximized) win.maximize();
  trackWindowState(win);
  installContextMenu(win, (key, params) => installed?.translate(key, params) ?? key);
  if (process.platform !== 'darwin') {
    const languages = pickSpellCheckerLanguages(
      app.getPreferredSystemLanguages(),
      win.webContents.session.availableSpellCheckerLanguages,
    );
    if (languages.length > 0) win.webContents.session.setSpellCheckerLanguages(languages);
  }

  win.once('ready-to-show', () => win.show());

  // Angular build outputs to dist/renderer/browser/index.html. Resolve from
  // the project root since the compiled main lives several levels deep under
  // dist/main/main/shell.
  const isDev = process.argv.includes('--dev');
  const devRendererUrl = process.env['ELECTRON_RENDERER_URL'];
  const indexFile = path.join(app.getAppPath(), 'dist', 'renderer', 'browser', 'index.html');
  const appUrl = isDev && devRendererUrl ? devRendererUrl : pathToFileURL(indexFile).href;
  if (isDev && devRendererUrl) {
    void win.loadURL(devRendererUrl);
  } else {
    win.loadFile(indexFile);
  }
  if (isDev) win.webContents.openDevTools({ mode: 'detach' });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternal(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    const verdict = navigationVerdict(url, { appUrl });
    if (verdict === 'allow') return;
    event.preventDefault();
    if (verdict === 'external') void shell.openExternal(url);
  });
  // The renderer holds back an unload while files are unsaved: closing, quitting and
  // reloading all go through here.
  win.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      message: mainText('main.editor.unsavedChanges'),
      buttons: [mainText('main.editor.keepEditing'), mainText('main.editor.discard')],
      defaultId: 0,
      cancelId: 0,
    });
    // Preventing this event is what lets the unload go ahead.
    if (choice === 1) event.preventDefault();
  });
  // ⌘R reloads without `will-navigate` and would leave the window blank.
  win.webContents.on('did-fail-load', (_event, _code, _description, url, isMainFrame) => {
    const route = isMainFrame ? strandedAppRoute(url, { appUrl }) : null;
    if (route !== null) void win.loadFile(indexFile, { hash: route });
  });

  return win;
}

ipcMain.handle(IPC.windowMinimize, () => {
  const win = getMainWindow();
  if (!win) return false;
  win.minimize();
  return true;
});

ipcMain.handle(IPC.windowToggleMaximize, () => {
  const win = getMainWindow();
  if (!win) return false;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
  return true;
});

ipcMain.handle(IPC.windowClose, () => {
  const win = getMainWindow();
  if (!win) return false;
  win.close();
  return true;
});

ipcMain.handle(IPC.windowIsMaximized, () => {
  const win = getMainWindow();
  return win?.isMaximized() ?? false;
});

const isPrimaryInstance = claimSingleInstance(app, getMainWindow, process.argv.includes('--dev'));

if (isPrimaryInstance) void app.whenReady().then(() => {
  installed = bootstrap({ getMainWindow });
  mainWindow = createWindow();
  onFileSetAside((file) => {
    void dialog.showMessageBox({ type: 'warning', message: mainText('main.safeFile.setAside', { file }) });
  });

  // Defer per-feature ready hooks until the renderer has finished its first
  // paint, so heavy work (Whisper warm-up, etc.) never competes with Angular
  // bootstrap.
  mainWindow.webContents.once('did-finish-load', () => {
    setTimeout(() => {
      if (!installed) return;
      for (const feature of installed.features) {
        if (!feature.onReady) continue;
        void Promise.resolve(feature.onReady(installed.ctx)).catch((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          console.error(`[feature:${feature.id}] onReady failed:`, message);
        });
      }
    }, 1500);
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

/** How long quitting waits for agents and commands to close before killing them. */
const QUIT_GRACE_MS = 3_000;
let quitting = false;
let processesGone = false;

// `will-quit`, not `before-quit`: nothing is torn down until the windows have agreed
// to close, so cancelling the unsaved-files question leaves the app as it was.
app.on('will-quit', (event) => {
  if (processesGone) return;
  // A second Cmd+Q while waiting must not skip the SIGKILL.
  if (quitting) return event.preventDefault();
  quitting = true;
  if (installed) beforeQuit(installed.features);
  terminateTrackedProcesses();
  if (liveProcessCount() === 0) {
    processesGone = true;
    return;
  }
  event.preventDefault();
  void waitForProcesses(QUIT_GRACE_MS).then(() => {
    killTrackedProcesses();
    processesGone = true;
    app.quit();
  });
});

// Children lead their own groups and no longer get the terminal's Ctrl+C: quit
// properly, however many times the signal arrives (`electron` forwards it again).
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => app.quit());
