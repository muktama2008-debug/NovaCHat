const { app, BrowserWindow, Menu, Tray, nativeImage, session, shell } = require('electron');
const fs = require('fs');
const path = require('path');

const DEFAULT_URL = 'https://ais-pre-pkuhn2l4xzezztkfk47prv-292890772985.asia-northeast1.run.app';

function resolveAppUrl() {
  try {
    const cfgPath = path.join(__dirname, 'app-config.json');
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (cfg.appUrl && /^https?:\/\//i.test(cfg.appUrl)) {
        return cfg.appUrl;
      }
    }
  } catch {
    // ignore invalid config
  }
  return process.env.NOVA_APP_URL || DEFAULT_URL;
}

const APP_URL = resolveAppUrl();
let mainWindow = null;
let tray = null;
let isQuitting = false;

function createWindow() {
  const iconPath = path.join(__dirname, 'icon.png');
  const icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : undefined;

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 640,
    title: 'NOVA Messenger',
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    icon,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    const allowed = ['media', 'audioCapture', 'notifications', 'clipboard-sanitized-write'];
    callback(allowed.includes(permission));
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  void mainWindow.loadURL(APP_URL);
}

function createTray() {
  const iconPath = path.join(__dirname, 'icon.png');
  const icon = fs.existsSync(iconPath)
    ? nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 })
    : nativeImage.createEmpty();

  tray = new Tray(icon);
  tray.setToolTip('NOVA Messenger');
  const menu = Menu.buildFromTemplate([
    {
      label: 'Open NOVA Messenger',
      click: () => {
        mainWindow?.show();
        mainWindow?.focus();
      },
    },
    { type: 'separator' },
    {
      label: 'Quit NOVA Messenger',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
  tray.on('double-click', () => {
    mainWindow?.show();
    mainWindow?.focus();
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    createWindow();
    createTray();
  });
}

app.on('before-quit', () => {
  isQuitting = true;
});
