/**
 * Electron shell for Allocate.
 *
 * Starts the bundled Next.js server on a random loopback port, with the SQLite
 * database in a per-user (or, for the Windows portable build, next-to-the-exe)
 * data folder, and shows it in a window. See lib/desktop.ts for why the server
 * insists on a per-launch token cookie.
 */
const { app, BrowserWindow, Menu, dialog, session, shell } = require('electron');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const COOKIE = 'allocate_desktop';
const DB_NAME = 'allocate.db';

const root = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..');
const serverDir = app.isPackaged ? path.join(root, 'server') : path.join(root, '.next', 'standalone');
const migrationsDir = app.isPackaged ? path.join(root, 'migrations') : path.join(root, 'prisma', 'migrations-sql');
const initialDb = app.isPackaged ? path.join(root, 'initial.db') : path.join(root, 'build', 'initial.db');

let serverProcess = null;
let mainWindow = null;
let dataDir = null;
let port = 0;
let quitting = false;

function writable(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** Windows portable build keeps its data beside the .exe, so it travels on a USB stick. */
function resolveDataDir() {
  const portable = process.env.PORTABLE_EXECUTABLE_DIR;
  if (portable) {
    const beside = path.join(portable, 'AllocateData');
    if (writable(beside)) return beside;
  }
  const dir = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port: p } = probe.address();
      probe.close(() => resolve(p));
    });
  });

/** Runs a Node script with Electron's own runtime (no separate Node install needed). */
function runNode(script, args, env, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd,
      env: { ...process.env, ...env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve(output) : reject(new Error(output || `exit ${code}`))));
  });
}

const dbUrl = (file) => `file:${file}?connection_limit=1`;

async function prepareDatabase(dbFile) {
  if (!fs.existsSync(dbFile) && fs.existsSync(initialDb)) fs.copyFileSync(initialDb, dbFile);
  // The runner must sit beside the server's node_modules to find @prisma/client
  // (the packaged copy is put there by electron/after-pack.cjs).
  const runner = path.join(serverDir, 'migrate.cjs');
  if (!app.isPackaged) fs.copyFileSync(path.join(__dirname, 'migrate.cjs'), runner);
  await runNode(runner, [migrationsDir], { DATABASE_URL: dbUrl(dbFile) }, serverDir);
}

async function startServer(dbFile, token) {
  port = await freePort();
  serverProcess = spawn(process.execPath, [path.join(serverDir, 'server.js')], {
    cwd: serverDir,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      HOSTNAME: '127.0.0.1',
      PORT: String(port),
      DATABASE_URL: dbUrl(dbFile),
      AUTH_SECRET: crypto.randomBytes(32).toString('hex'),
      AUTH_TRUST_HOST: 'true',
      ALLOCATE_DESKTOP_TOKEN: token,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log = fs.createWriteStream(path.join(dataDir, 'server.log'), { flags: 'a' });
  serverProcess.stdout.pipe(log);
  serverProcess.stderr.pipe(log);
  serverProcess.once('exit', (code) => {
    serverProcess = null;
    if (!quitting) {
      dialog.showErrorBox('Allocate stopped', `The timetable server exited unexpectedly (code ${code}). See server.log in ${dataDir}.`);
      app.quit();
    }
  });
  await waitForServer();
}

function waitForServer() {
  const deadline = Date.now() + 60_000;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 2000 }, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', retry);
      req.on('timeout', () => req.destroy());
    };
    const retry = () => (Date.now() > deadline ? reject(new Error('The server did not start in time.')) : setTimeout(attempt, 250));
    attempt();
  });
}

function stopServer() {
  quitting = true;
  if (serverProcess) serverProcess.kill();
}

function openExternalSafely(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(url);
  } catch {
    /* ignore malformed URLs */
  }
}

async function createWindow(token) {
  await session.defaultSession.cookies.set({
    url: `http://127.0.0.1:${port}`,
    name: COOKIE,
    value: token,
    httpOnly: true,
    sameSite: 'strict',
  });

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: 'Allocate',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });

  const origin = `http://127.0.0.1:${port}`;
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(origin)) openExternalSafely(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(origin)) {
      event.preventDefault();
      openExternalSafely(url);
    }
  });
  mainWindow.on('closed', () => (mainWindow = null));
  await mainWindow.loadURL(`${origin}/`);
}

async function backupDatabase() {
  const stamp = new Date().toISOString().slice(0, 10);
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: 'Back up the timetable database',
    defaultPath: `allocate-backup-${stamp}.db`,
    filters: [{ name: 'Allocate database', extensions: ['db'] }],
  });
  if (canceled || !filePath) return;
  fs.copyFileSync(path.join(dataDir, DB_NAME), filePath);
  dialog.showMessageBox(mainWindow, { message: 'Backup saved.', detail: filePath });
}

async function restoreDatabase() {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Restore from a backup',
    properties: ['openFile'],
    filters: [{ name: 'Allocate database', extensions: ['db'] }],
  });
  if (canceled || !filePaths[0]) return;
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    buttons: ['Restore and restart', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    message: 'Replace the current timetable data with this backup?',
    detail: 'The current database is kept next to it as allocate.db.before-restore.',
  });
  if (response !== 0) return;
  const target = path.join(dataDir, DB_NAME);
  stopServer();
  fs.copyFileSync(target, `${target}.before-restore`);
  fs.copyFileSync(filePaths[0], target);
  app.relaunch();
  app.quit();
}

function buildMenu() {
  const template = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Back up database…', click: backupDatabase },
        { label: 'Restore from backup…', click: restoreDatabase },
        { label: 'Show data folder', click: () => shell.openPath(dataDir) },
        { type: 'separator' },
        { role: process.platform === 'darwin' ? 'close' : 'quit' },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      dataDir = resolveDataDir();
      const dbFile = path.join(dataDir, DB_NAME);
      const token = crypto.randomBytes(24).toString('hex');
      buildMenu();
      await prepareDatabase(dbFile);
      await startServer(dbFile, token);
      await createWindow(token);
    } catch (error) {
      const message = String(error && error.stack ? error.stack : error);
      try {
        fs.appendFileSync(path.join(dataDir || app.getPath('userData'), 'startup-error.log'), `${new Date().toISOString()}\n${message}\n\n`);
      } catch {
        /* nowhere to write; the dialog below still shows it */
      }
      dialog.showErrorBox('Allocate could not start', message.slice(0, 1500));
      app.quit();
    }
  });

  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', stopServer);
}
