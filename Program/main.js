const { app, BrowserWindow, ipcMain, dialog, shell, Menu, clipboard, nativeImage } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

app.setName('角色提詞庫');
const legacyDataDir = app.getPath('userData');
const appFolder = () => app.isPackaged ? path.dirname(app.getPath('exe')) : app.getAppPath();
const rootDir = () => path.dirname(appFolder());
const dataDir = () => path.join(rootDir(), 'UserData');
const oldDataDirs = () => [path.join(rootDir(), '角色提詞庫資料'), path.join(appFolder(), '角色提詞庫資料')];
app.disableHardwareAcceleration();
Menu.setApplicationMenu(null);
const dataPath = () => path.join(dataDir(), 'characters.json');
const errorPath = () => path.join(dataDir(), 'error.log');
let saveQueue = Promise.resolve();
let readOnly = false;
let lastSnapshot = 0;
const SNAPSHOT_EVERY = 30 * 60 * 1000, SNAPSHOT_KEEP = 30, TRASH_DAYS = 30;
const MISSING_IMAGE = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="100%" height="100%" fill="#444"/><text x="50%" y="50%" fill="#ddd" font-size="20" text-anchor="middle" font-family="sans-serif">找不到圖片檔</text></svg>');

const exists = p => fs.access(p).then(() => true, () => false);
async function migratePortableData() {
  const dest = dataDir();
  await fs.mkdir(dest, { recursive: true });
  for (const old of oldDataDirs()) {
    if (!(await exists(old))) continue;
    for (const name of ['characters.json', 'characters.json.bak', 'error.log']) {
      const from = path.join(old, name), to = path.join(dest, name);
      if (await exists(from) && !(await exists(to))) await fs.copyFile(from, to);
    }
    for (const name of ['images', 'imports', 'backups', 'trash']) {
      const from = path.join(old, name), to = path.join(dest, name);
      if (await exists(from) && !(await exists(to))) await fs.cp(from, to, { recursive: true, force: false });
    }
  }
}
function stamp(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
async function reportError(title, error) {
  const details = error && error.stack ? error.stack : String(error);
  await fs.mkdir(dataDir(), { recursive: true }).catch(() => {});
  await fs.appendFile(errorPath(), `[${new Date().toISOString()}] ${title}\n${details}\n\n`, 'utf8').catch(() => {});
  dialog.showErrorBox(title, `${details}\n\n錯誤紀錄：${errorPath()}`);
}
process.on('uncaughtException', error => { reportError('角色提詞庫發生錯誤', error); });
process.on('unhandledRejection', reason => { reportError('角色提詞庫發生錯誤', reason); });

// Keep timestamped copies of characters.json in backups/ (at most SNAPSHOT_KEEP).
async function snapshot() {
  if (!(await exists(dataPath()))) return;
  const dir = path.join(dataDir(), 'backups');
  await fs.mkdir(dir, { recursive: true });
  await fs.copyFile(dataPath(), path.join(dir, `characters-${stamp()}.json`));
  lastSnapshot = Date.now();
  const files = (await fs.readdir(dir)).filter(n => /^characters-.*\.json$/.test(n)).sort();
  for (const n of files.slice(0, Math.max(0, files.length - SNAPSHOT_KEEP))) await fs.unlink(path.join(dir, n)).catch(() => {});
}

// Images that are no longer referenced are moved to trash/ instead of being deleted.
async function moveToTrash(imageDir, keep) {
  const stale = (await fs.readdir(imageDir)).filter(n => !keep.has(n));
  if (!stale.length) return;
  const trash = path.join(dataDir(), 'trash');
  await fs.mkdir(trash, { recursive: true });
  const t = stamp();
  for (const n of stale) {
    const dest = path.join(trash, `${t}-${n}`);
    try { await fs.rename(path.join(imageDir, n), dest); await fs.utimes(dest, new Date(), new Date()); } catch {}
  }
}

async function pruneTrash() {
  const dir = path.join(dataDir(), 'trash');
  let names;
  try { names = await fs.readdir(dir); } catch { return; }
  const limit = Date.now() - TRASH_DAYS * 86400000;
  for (const n of names) {
    const p = path.join(dir, n);
    try { if ((await fs.stat(p)).mtimeMs < limit) await fs.unlink(p); } catch {}
  }
}

async function loadLegacy() {
  if (path.resolve(legacyDataDir) === path.resolve(dataDir())) return [];
  let chars;
  try { chars = JSON.parse(await fs.readFile(path.join(legacyDataDir, 'characters.json'), 'utf8')); }
  catch (legacyError) { if (legacyError.code === 'ENOENT') return []; throw legacyError; }
  await fs.mkdir(dataDir(), { recursive: true });
  const oldImages = path.join(legacyDataDir, 'images');
  try { await fs.cp(oldImages, path.join(dataDir(), 'images'), { recursive: true, force: false, errorOnExist: false }); }
  catch (copyError) { if (copyError.code !== 'ENOENT') throw copyError; }
  await fs.copyFile(path.join(legacyDataDir, 'characters.json'), dataPath());
  return chars;
}

ipcMain.handle('data:load', async () => {
  const warnings = [];
  readOnly = false;
  let chars;
  try { chars = JSON.parse(await fs.readFile(dataPath(), 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') {
      try { chars = await loadLegacy(); } catch { chars = []; }
    } else {
      // characters.json exists but cannot be read or parsed: try the previous copy, otherwise go read-only.
      try {
        chars = JSON.parse(await fs.readFile(dataPath() + '.bak', 'utf8'));
        const corrupt = path.join(dataDir(), `characters.corrupt-${stamp()}.json`);
        await fs.copyFile(dataPath(), corrupt).catch(() => {});
        await fs.copyFile(dataPath() + '.bak', dataPath());
        warnings.push(`characters.json 讀取失敗，已改用上一份備份（characters.json.bak）。損壞的原檔另存為 ${path.basename(corrupt)}。`);
      } catch {
        readOnly = true;
        return { chars: [], readOnly: true, warnings, error: `characters.json 讀取失敗（${error.message}），也沒有可用的備份。` };
      }
    }
  }
  if (!Array.isArray(chars)) {
    readOnly = true;
    return { chars: [], readOnly: true, warnings, error: 'characters.json 的格式不正確。' };
  }
  let missing = 0;
  for (const char of chars) {
    char.refs = char.refs || [];
    char.answers = char.answers || [];
    for (const kind of ['refs', 'answers']) for (const image of char[kind]) {
      try {
        const name = path.basename(image.file || '');
        if (!name) throw new Error('no file name');
        const ext = path.extname(name).slice(1).toLowerCase();
        const bytes = await fs.readFile(path.join(dataDir(), 'images', name));
        image.src = `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${bytes.toString('base64')}`;
      } catch {
        image.src = MISSING_IMAGE;
        image.missing = true;
        missing++;
      }
    }
  }
  if (missing) warnings.push(`${missing} 張圖片檔找不到，已用灰色占位圖顯示（資料記錄仍保留，可手動移除）。`);
  await snapshot().catch(() => {});
  await pruneTrash();
  return { chars, readOnly: false, warnings };
});

ipcMain.handle('data:import-markdown', async () => {
  const pick = await dialog.showOpenDialog({
    title: '選擇要匯入的 Markdown 檔',
    message: '請選擇匯出產生的 .md 檔；同一資料夾需保留 images 資料夾。',
    properties: ['openFile'],
    filters: [{ name: 'Markdown 檔（.md）', extensions: ['md'] }]
  });
  if (pick.canceled || !pick.filePaths.length) return [];
  const mdPath = pick.filePaths[0], base = path.dirname(mdPath);
  const importName = `${Date.now()}-${path.basename(mdPath, path.extname(mdPath)).replace(/[<>:"/\\|?*]/g, '_')}`;
  const importDir = path.join(dataDir(), 'imports', importName);
  await fs.mkdir(importDir, { recursive: true });
  await fs.copyFile(mdPath, path.join(importDir, path.basename(mdPath)));
  const copied = new Set();
  const lines = (await fs.readFile(mdPath, 'utf8')).split(/\r?\n/);
  const sections = [];
  let section = null, fenced = false;
  for (const line of lines) {
    if (/^`{3,}/.test(line)) fenced = !fenced;
    if (!fenced && line.startsWith('## ')) { section = { heading: line.slice(3), lines: [] }; sections.push(section); }
    else if (section) section.lines.push(line);
  }
  const imported = [];
  for (const [index, item] of sections.entries()) {
    const nameMatch = /^(.*?)(?:（([^）]*)）)?$/.exec(item.heading);
    const char = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, name: nameMatch[1], series: nameMatch[2] || '', prompt: '', notes: '', refs: [], answers: [], coverId: null, created: Date.now() - index };
    let kind = null;
    const body = item.lines.join('\n');
    const prompt = /### 提詞\s*\n(`{3,})[^\n]*\n([\s\S]*?)\n\1(?:\n|$)/.exec(body);
    if (prompt) char.prompt = prompt[2];
    const notes = /### 備註\s*\n([\s\S]*?)(?=\n### |$)/.exec(body);
    if (notes) char.notes = notes[1].trim();
    for (const line of item.lines) {
      if (line.startsWith('### 參考圖')) { kind = 'refs'; continue; }
      if (line.startsWith('### 生成圖')) { kind = 'answers'; continue; }
      const image = /^!\[(.*?)\]\((.*?)\)$/.exec(line);
      if (!kind || !image) continue;
      const relative = decodeURI(image[2]);
      const full = path.resolve(base, relative);
      if (path.isAbsolute(relative) || !full.startsWith(base + path.sep)) continue;
      const bytes = await fs.readFile(full);
      const backupImage = path.resolve(importDir, relative);
      if (!backupImage.startsWith(importDir + path.sep)) continue;
      if (!copied.has(backupImage)) {
        await fs.mkdir(path.dirname(backupImage), { recursive: true });
        await fs.copyFile(full, backupImage);
        copied.add(backupImage);
      }
      const ext = path.extname(full).slice(1).toLowerCase();
      const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
      char[kind].push({ id, src: `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${bytes.toString('base64')}` });
      if (image[1].includes('封面')) char.coverId = id;
    }
    imported.push(char);
  }
  return imported;
});

ipcMain.handle('data:save', (_event, chars) => {
  saveQueue = saveQueue.catch(() => {}).then(async () => {
    if (readOnly) throw new Error('唯讀模式：資料讀取失敗，已拒絕存檔');
    if (!Array.isArray(chars)) throw new Error('Invalid data');
    const file = dataPath(), temp = file + '.tmp';
    const imageDir = path.join(dataDir(), 'images');
    await fs.mkdir(imageDir, { recursive: true });
    const saved = new Set();
    let incomplete = false;
    const stored = chars.map(char => {
      const copy = { ...char };
      for (const kind of ['refs', 'answers']) copy[kind] = (char[kind] || []).map(image => {
        if (image.file) saved.add(path.basename(image.file)); else incomplete = true;
        return { id: image.id, file: image.file };
      });
      return copy;
    });
    // Keep the previous valid file as .bak, plus a timestamped copy every 30 minutes.
    try {
      const current = await fs.readFile(file, 'utf8');
      JSON.parse(current);
      await fs.writeFile(file + '.bak', current, 'utf8');
      if (Date.now() - lastSnapshot > SNAPSHOT_EVERY) await snapshot();
    } catch {}
    await fs.writeFile(temp, JSON.stringify(stored), 'utf8');
    await fs.rename(temp, file);
    if (!incomplete) await moveToTrash(imageDir, saved);
  });
  return saveQueue;
});

ipcMain.handle('data:save-image', async (_event, id, src) => {
  if (readOnly) throw new Error('唯讀模式：資料讀取失敗，已拒絕存檔');
  if (!/^[A-Za-z0-9_-]+$/.test(id || '')) throw new Error('Invalid image id');
  const match = /^data:image\/(\w+);base64,(.+)$/s.exec(src || '');
  if (!match) throw new Error('Invalid image data');
  const ext = match[1].replace('jpeg', 'jpg'), name = `${id}.${ext}`;
  const dir = path.join(dataDir(), 'images');
  saveQueue = saveQueue.catch(() => {}).then(async () => {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, name), Buffer.from(match[2], 'base64'));
    return name;
  });
  return saveQueue;
});

ipcMain.handle('data:open-folder', () => shell.openPath(dataDir()));
ipcMain.handle('data:copy-image', (_event, src) => {
  const image = nativeImage.createFromDataURL(src);
  if (image.isEmpty()) throw new Error('Invalid image data');
  clipboard.writeImage(image);
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 760,
    minHeight: 600,
    backgroundColor: '#eceef1',
    roundedCorners: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  win.webContents.on('context-menu', (_event, params) => {
    let template;
    if (params.isEditable) {
      const flags = params.editFlags || {};
      template = [
        { label: '復原', role: 'undo', enabled: !!flags.canUndo },
        { label: '重做', role: 'redo', enabled: !!flags.canRedo },
        { type: 'separator' },
        { label: '剪下', role: 'cut', enabled: !!flags.canCut },
        { label: '複製', role: 'copy', enabled: !!flags.canCopy },
        { label: '貼上', role: 'paste', enabled: !!flags.canPaste },
        { type: 'separator' },
        { label: '全選', role: 'selectAll' }
      ];
    } else if (params.selectionText) {
      template = [{ label: '複製', role: 'copy' }];
    }
    if (template) Menu.buildFromTemplate(template).popup({ window: win });
  });
  // Let the page flush any pending (debounced) save before the window closes.
  let closing = false, flushedOk = false, flushTimer;
  win.on('close', event => {
    if (flushedOk) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    win.webContents.send('app:before-close');
    flushTimer = setTimeout(() => { flushedOk = true; win.close(); }, 3000);
  });
  const onFlushed = event => {
    if (event.sender !== win.webContents) return;
    clearTimeout(flushTimer);
    flushedOk = true;
    win.close();
  };
  ipcMain.on('app:flushed', onFlushed);
  win.on('closed', () => ipcMain.removeListener('app:flushed', onFlushed));
  win.loadFile('index.html').catch(error => {
    console.error(error);
    reportError('角色提詞庫無法開啟', error);
  });
}

app.whenReady().then(async () => {
  await migratePortableData();
  await fs.mkdir(dataDir(), { recursive: true });
  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
}).catch(error => {
  console.error(error);
  reportError('角色提詞庫啟動失敗', error);
});
let quitting = false;
app.on('before-quit', event => {
  if (quitting) return;
  event.preventDefault();
  saveQueue.catch(() => {}).finally(() => { quitting = true; app.quit(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
