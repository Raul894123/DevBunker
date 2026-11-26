const { app, BrowserWindow, Tray, Menu, ipcMain, shell, clipboard, nativeImage, session } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const net = require('net');
const { spawn } = require('child_process');

const SINGLE_LOCK = app.requestSingleInstanceLock();
if (!SINGLE_LOCK) {
  app.quit();
}

const DEFAULT_PORT = 8080;
let mainWindow = null;
let tray = null;
let serverProc = null;
let isQuitting = false;
let balloonShown = false;
let activeLocalPort = DEFAULT_PORT;

const DESKTOP_I18N = {
  de: {
    statusRemote: (u) => `DevBunker: Remote-Knoten (${u})`,
    statusRunning: (p) => `DevBunker: Laeuft im Hintergrund (:${p})`,
    statusStopped: 'DevBunker: Lokaler Server gestoppt',
    tooltipSuffix: 'Klicken zum Oeffnen',
    openApp: 'DevBunker oeffnen',
    copyUrl: 'Server-Adresse kopieren',
    openDataDir: 'Datenordner oeffnen (DB & Git)',
    autoStartWin: 'Mit Windows im Hintergrund starten',
    autoStartMac: 'Bei macOS-Anmeldung im Hintergrund starten',
    autoStartLinux: 'Beim Systemstart im Hintergrund starten',
    restartLocal: 'Lokalen Server neustarten',
    quitStop: 'Vollstaendig beenden (Server stoppen)',
    balloonTitle: 'DevBunker laeuft im Hintergrund',
    balloonBody: 'Lokaler Server und Messenger bleiben aktiv. Symbol im Infobereich verfuegbar.',
    quitMac: 'DevBunker beenden (Server stoppen)',
    editMenu: 'Bearbeiten',
    viewMenu: 'Ansicht',
    windowMenu: 'Fenster',
  },
  en: {
    statusRemote: (u) => `DevBunker: Remote Node (${u})`,
    statusRunning: (p) => `DevBunker: Running in background (:${p})`,
    statusStopped: 'DevBunker: Local server stopped',
    tooltipSuffix: 'Click to open',
    openApp: 'Open DevBunker',
    copyUrl: 'Copy server URL',
    openDataDir: 'Open data folder (DB & Git)',
    autoStartWin: 'Start with Windows (background)',
    autoStartMac: 'Launch at macOS login (background)',
    autoStartLinux: 'Start at login (background)',
    restartLocal: 'Restart local server',
    quitStop: 'Quit Completely (Stop Server)',
    balloonTitle: 'DevBunker is running in the background',
    balloonBody: 'Local server & messenger remain active in the Windows notification tray.',
    quitMac: 'Quit DevBunker (Stop Server)',
    editMenu: 'Edit',
    viewMenu: 'View',
    windowMenu: 'Window',
  },
  es: {
    statusRemote: (u) => `DevBunker: Nodo remoto (${u})`,
    statusRunning: (p) => `DevBunker: Activo en segundo plano (:${p})`,
    statusStopped: 'DevBunker: Servidor local detenido',
    tooltipSuffix: 'Clic para abrir',
    openApp: 'Abrir DevBunker',
    copyUrl: 'Copiar direccion del servidor',
    openDataDir: 'Abrir carpeta de datos (BD y Git)',
    autoStartWin: 'Iniciar con Windows en segundo plano',
    autoStartMac: 'Iniciar con macOS en segundo plano',
    autoStartLinux: 'Iniciar con el sistema en segundo plano',
    restartLocal: 'Reiniciar servidor local',
    quitStop: 'Salir completamente (Detener servidor)',
    balloonTitle: 'DevBunker sigue activo en segundo plano',
    balloonBody: 'El servidor local y la mensajeria siguen activos en la bandeja del sistema.',
    quitMac: 'Salir de DevBunker (Detener servidor)',
    editMenu: 'Edicion',
    viewMenu: 'Ver',
    windowMenu: 'Ventana',
  },
  ru: {
    statusRemote: (u) => `DevBunker: Удалённый узел (${u})`,
    statusRunning: (p) => `DevBunker: Работает в фоне (:${p})`,
    statusStopped: 'DevBunker: Локальный сервер остановлен',
    tooltipSuffix: 'Нажмите чтобы открыть',
    openApp: 'Открыть DevBunker',
    copyUrl: 'Скопировать адрес сервера',
    openDataDir: 'Открыть папку данных (БД и Git)',
    autoStartWin: 'Запускать вместе с Windows (в фоне)',
    autoStartMac: 'Запускать при входе в macOS (в фоне)',
    autoStartLinux: 'Запускать при входе в систему (в фоне)',
    restartLocal: 'Перезапустить локальный сервер',
    quitStop: 'Полностью выйти (Остановить сервер)',
    balloonTitle: 'DevBunker работает в фоне',
    balloonBody: 'Локальный сервер и мессенджер активны. Значок доступен в панели фоновых значков справа внизу.',
    quitMac: 'Полностью выйти (Остановить сервер)',
    editMenu: 'Правка',
    viewMenu: 'Вид',
    windowMenu: 'Окно',
  },
};

function normalizeLang(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s.startsWith('de')) return 'de';
  if (s.startsWith('es')) return 'es';
  if (s.startsWith('ru')) return 'ru';
  if (s.startsWith('en')) return 'en';
  return 'en';
}

function detectSystemLang() {
  try {
    const loc = app.getLocale && app.getLocale();
    if (loc) return normalizeLang(loc);
  } catch {
    // Fallback below
  }
  try {
    return normalizeLang(Intl.DateTimeFormat().resolvedOptions().locale);
  } catch {
    return 'en';
  }
}

function getDesktopStrings() {
  return DESKTOP_I18N[normalizeLang(settings.language)] || DESKTOP_I18N.en;
}

function getSettingsPath() {
  return path.join(app.getPath('userData'), 'desktop-settings.json');
}

function getDataDir() {
  return path.join(app.getPath('userData'), 'server-data');
}

function loadSettings() {
  const defaults = {
    mode: 'local',
    localPort: DEFAULT_PORT,
    remoteUrl: '',
    autoStart: false,
    language: detectSystemLang(),
  };
  try {
    const raw = fs.readFileSync(getSettingsPath(), 'utf8');
    const parsed = JSON.parse(raw);
    return {
      ...defaults,
      ...parsed,
      language: normalizeLang(parsed.language || defaults.language),
    };
  } catch {
    return defaults;
  }
}

function saveSettings(next) {
  fs.mkdirSync(path.dirname(getSettingsPath()), { recursive: true });
  fs.writeFileSync(getSettingsPath(), JSON.stringify(next, null, 2), 'utf8');
}

let settings = loadSettings();

// Allow WebCrypto API on plain HTTP LAN servers when connecting to a remote office node
if (settings.mode === 'remote' && settings.remoteUrl && settings.remoteUrl.startsWith('http://')) {
  try {
    const u = new URL(settings.remoteUrl);
    app.commandLine.appendSwitch('unsafely-treat-insecure-origin-as-secure', u.origin);
  } catch {
    // Ignore invalid stored URL
  }
}

function resolveServerBinary() {
  const exeName = process.platform === 'win32' ? 'devbunker-server.exe' : 'devbunker-server';
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'bin', exeName);
  }
  const candidates = [
    path.join(__dirname, '..', 'bin', exeName),
    path.join(__dirname, '..', process.platform === 'win32' ? 'devbunker.exe' : 'devbunker'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0];
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => resolve(false));
    tester.once('listening', () => tester.close(() => resolve(true)));
    tester.listen(port, '0.0.0.0');
  });
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '0.0.0.0', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 18440;
      srv.close(() => resolve(port));
    });
  });
}

function probeDevBunker(url) {
  return new Promise((resolve) => {
    try {
      const req = http.get(`${url}/api/v1/node/status`, { timeout: 800 }, (res) => {
        let body = '';
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body);
            resolve(parsed && parsed.name === 'DevBunker');
          } catch {
            resolve(false);
          }
        });
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
    } catch {
      resolve(false);
    }
  });
}

function waitForServer(url, timeoutMs = 9000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      if (await probeDevBunker(url)) {
        resolve(url);
        return;
      }
      if (Date.now() - started >= timeoutMs) {
        reject(new Error('Embedded DevBunker server did not respond in time'));
        return;
      }
      setTimeout(tick, 150);
    };
    void tick();
  });
}

async function ensureLocalServer() {
  if (serverProc && !serverProc.killed) {
    const localUrl = `http://127.0.0.1:${activeLocalPort}`;
    if (await probeDevBunker(localUrl)) {
      return localUrl;
    }
  }

  let port = settings.localPort || DEFAULT_PORT;
  const free = await isPortFree(port);
  if (!free) {
    port = await findFreePort();
  }
  activeLocalPort = port;

  const binPath = resolveServerBinary();
  if (!fs.existsSync(binPath)) {
    throw new Error(`Embedded server binary missing at: ${binPath}`);
  }
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(binPath, 0o755);
    } catch {
      // Best-effort executable bit
    }
  }

  const dataDir = getDataDir();
  fs.mkdirSync(dataDir, { recursive: true });

  serverProc = spawn(binPath, ['serve', '--port', String(port), '--data-dir', dataDir], {
    cwd: dataDir,
    windowsHide: true,
    stdio: 'ignore',
  });

  serverProc.on('exit', () => {
    serverProc = null;
    updateTrayState();
  });

  const localUrl = `http://127.0.0.1:${port}`;
  await waitForServer(localUrl);
  updateTrayState();
  return localUrl;
}

function stopLocalServer() {
  if (!serverProc) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(serverProc.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
    } else {
      serverProc.kill('SIGTERM');
    }
  } catch {
    // Best-effort cleanup
  }
  serverProc = null;
}

function getActiveUrl() {
  if (settings.mode === 'remote' && settings.remoteUrl) {
    return settings.remoteUrl.replace(/\/+$/, '');
  }
  return `http://127.0.0.1:${activeLocalPort}`;
}

function getDesktopState() {
  return {
    mode: settings.mode,
    activeUrl: getActiveUrl(),
    localUrl: `http://127.0.0.1:${activeLocalPort}`,
    remoteUrl: settings.remoteUrl || '',
    autoStart: Boolean(settings.autoStart),
    isMaximized: Boolean(mainWindow && mainWindow.isMaximized()),
    serverRunning: Boolean(serverProc && !serverProc.killed),
    dataDir: getDataDir(),
    language: normalizeLang(settings.language),
  };
}

function getAssetPath(name) {
  return path.join(__dirname, 'assets', name);
}

function getTrayIconFile(isRemote) {
  if (process.platform === 'win32') {
    return isRemote ? 'tray-remote.ico' : 'tray-active.ico';
  }
  if (process.platform === 'darwin') {
    return isRemote ? 'tray-mac-remote.png' : 'tray-mac.png';
  }
  return isRemote ? 'tray-remote.png' : 'tray-active.png';
}

function getAutoStartLabel(strings) {
  if (process.platform === 'darwin') {
    return strings.autoStartMac;
  }
  if (process.platform === 'win32') {
    return strings.autoStartWin;
  }
  return strings.autoStartLinux;
}

function updateTrayState() {
  if (!tray) return;
  const strings = getDesktopStrings();
  const isRemote = settings.mode === 'remote' && Boolean(settings.remoteUrl);
  const iconFile = getTrayIconFile(isRemote);
  const iconPath = getAssetPath(iconFile);
  if (fs.existsSync(iconPath)) {
    tray.setImage(nativeImage.createFromPath(iconPath));
  }

  const statusLine = isRemote
    ? strings.statusRemote(getActiveUrl())
    : serverProc
    ? strings.statusRunning(activeLocalPort)
    : strings.statusStopped;

  tray.setToolTip(`${statusLine} - ${strings.tooltipSuffix}`);

  const menu = Menu.buildFromTemplate([
    { label: statusLine, enabled: false },
    { type: 'separator' },
    {
      label: strings.openApp,
      click: () => showMainWindow(),
    },
    {
      label: strings.copyUrl,
      click: () => clipboard.writeText(getActiveUrl()),
    },
    {
      label: strings.openDataDir,
      click: () => {
        fs.mkdirSync(getDataDir(), { recursive: true });
        void shell.openPath(getDataDir());
      },
    },
    { type: 'separator' },
    {
      label: getAutoStartLabel(strings),
      type: 'checkbox',
      checked: Boolean(settings.autoStart),
      click: (item) => {
        applyAutoStart(item.checked);
      },
    },
    {
      label: strings.restartLocal,
      enabled: settings.mode === 'local',
      click: async () => {
        stopLocalServer();
        await ensureLocalServer();
        if (mainWindow) await mainWindow.loadURL(getActiveUrl());
      },
    },
    { type: 'separator' },
    {
      label: strings.quitStop,
      click: () => {
        isQuitting = true;
        stopLocalServer();
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function applyAutoStart(enabled) {
  settings.autoStart = Boolean(enabled);
  saveSettings(settings);
  if (app.isPackaged) {
    app.setLoginItemSettings({
      openAtLogin: settings.autoStart,
      args: ['--hidden'],
    });
  }
  updateTrayState();
  return settings.autoStart;
}

function showMainWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  const isRemote = settings.mode === 'remote' && Boolean(settings.remoteUrl);
  tray = new Tray(nativeImage.createFromPath(getAssetPath(getTrayIconFile(isRemote))));
  tray.on('click', () => showMainWindow());
  tray.on('double-click', () => showMainWindow());
  updateTrayState();
}

function createWindow(startHidden) {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 600,
    frame: false,
    backgroundColor: '#09090b',
    show: !startHidden,
    icon: getAssetPath(process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('desktop:window-state', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('desktop:window-state', false);
  });

  mainWindow.on('close', (e) => {
    if (isQuitting) return;
    e.preventDefault();
    mainWindow.hide();
    if (tray && process.platform === 'win32' && !balloonShown) {
      const strings = getDesktopStrings();
      balloonShown = true;
      tray.displayBalloon({
        iconType: 'info',
        title: strings.balloonTitle,
        content: strings.balloonBody,
      });
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('did-fail-load', (_ev, errorCode, _desc, validatedURL) => {
    if (errorCode === -3 || validatedURL.startsWith('file://')) return;
    void mainWindow?.loadFile(path.join(__dirname, 'offline.html'));
  });
}

function registerIPC() {
  ipcMain.handle('desktop:minimize', () => {
    mainWindow?.minimize();
  });
  ipcMain.handle('desktop:toggle-maximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      return false;
    }
    mainWindow.maximize();
    return true;
  });
  ipcMain.handle('desktop:close-to-tray', () => {
    mainWindow?.close();
  });
  ipcMain.handle('desktop:quit', () => {
    isQuitting = true;
    stopLocalServer();
    app.quit();
  });
  ipcMain.handle('desktop:get-state', () => getDesktopState());
  ipcMain.handle('desktop:set-autostart', (_ev, enabled) => applyAutoStart(enabled));
  ipcMain.handle('desktop:set-language', (_ev, nextLang) => {
    settings.language = normalizeLang(nextLang);
    saveSettings(settings);
    updateTrayState();
    setupMacMenu();
    return getDesktopState();
  });
  ipcMain.handle('desktop:open-data-dir', () => {
    fs.mkdirSync(getDataDir(), { recursive: true });
    return shell.openPath(getDataDir());
  });
  ipcMain.handle('desktop:restart-local', async () => {
    stopLocalServer();
    const url = await ensureLocalServer();
    await mainWindow?.loadURL(url);
    return getDesktopState();
  });
  ipcMain.handle('desktop:switch-mode', async (_ev, opts) => {
    const mode = opts?.mode === 'remote' ? 'remote' : 'local';
    if (mode === 'remote') {
      let target = String(opts?.remoteUrl || '').trim();
      if (!/^https?:\/\//i.test(target)) {
        target = 'https://' + target;
      }
      target = target.replace(/\/+$/, '');
      const parsed = new URL(target);
      if (parsed.protocol === 'http:') {
        // Persist setting; user may also restart if browser origin flag needs fresh launch,
        // or connect directly over localhost/HTTPS immediately.
        settings.remoteUrl = target;
      }
      settings.mode = 'remote';
      settings.remoteUrl = target;
      saveSettings(settings);
      stopLocalServer();
      updateTrayState();
      await mainWindow?.loadURL(target);
      return getDesktopState();
    }

    settings.mode = 'local';
    saveSettings(settings);
    const localUrl = await ensureLocalServer();
    updateTrayState();
    await mainWindow?.loadURL(localUrl);
    return getDesktopState();
  });
}

function setupMacMenu() {
  if (process.platform !== 'darwin') return;
  const strings = getDesktopStrings();
  const appMenu = Menu.buildFromTemplate([
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        {
          label: strings.quitMac,
          accelerator: 'Cmd+Q',
          click: () => {
            isQuitting = true;
            stopLocalServer();
            app.quit();
          },
        },
      ],
    },
    {
      label: strings.editMenu,
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: strings.viewMenu,
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: strings.windowMenu,
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
  ]);
  Menu.setApplicationMenu(appMenu);
}

app.on('second-instance', () => {
  showMainWindow();
});

app.on('activate', () => {
  if (!mainWindow) {
    createWindow(false);
    void mainWindow.loadURL(getActiveUrl());
  } else {
    showMainWindow();
  }
});

app.on('before-quit', () => {
  isQuitting = true;
  stopLocalServer();
});

app.whenReady().then(async () => {
  if (!fs.existsSync(getSettingsPath())) {
    settings.language = detectSystemLang();
  }
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(
      permission === 'media' ||
        permission === 'clipboard-read' ||
        permission === 'clipboard-sanitized-write'
    );
  });

  const startHidden = process.argv.includes('--hidden');
  setupMacMenu();
  registerIPC();
  createTray();
  createWindow(startHidden);

  try {
    if (settings.mode === 'remote' && settings.remoteUrl) {
      await mainWindow.loadURL(getActiveUrl());
    } else {
      const localUrl = await ensureLocalServer();
      await mainWindow.loadURL(localUrl);
    }
  } catch (err) {
    await mainWindow.loadFile(path.join(__dirname, 'offline.html'));
    console.error('[devbunker-desktop] startup error:', err);
  }
});
