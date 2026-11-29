'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, dialog } = require('electron');

let mainWindow = null;
let serverInstance = null;

async function startBackendServer() {
  const serverEntry = path.join(__dirname, '..', 'src', 'server.ts');
  const mod = await import(pathToFileURL(serverEntry).href);
  const dbPath = path.join(app.getPath('userData'), 'stockpulse.sqlite');
  serverInstance = await mod.startStockPulseServer({
    dbPath,
    host: '127.0.0.1',
    port: 0,
    seedDemo: true,
    sweeperIntervalMs: 60_000,
  });
  return serverInstance;
}

async function createWindow() {
  const srv = await startBackendServer();

  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 390,
    minHeight: 640,
    backgroundColor: '#0b0f14',
    title: 'StockPulse — Multi-Warehouse Inventory & OMS',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  await mainWindow.loadURL(srv.url);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  try {
    await createWindow();
  } catch (err) {
    dialog.showErrorBox('StockPulse Startup Error', err instanceof Error ? err.message : String(err));
    app.quit();
  }

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      await createWindow();
    }
  });
});

let isQuitting = false;
app.on('before-quit', async (event) => {
  if (serverInstance && !isQuitting) {
    event.preventDefault();
    isQuitting = true;
    try {
      await serverInstance.close();
    } finally {
      serverInstance = null;
      app.quit();
    }
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
