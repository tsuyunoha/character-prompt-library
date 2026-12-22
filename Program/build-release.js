const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const asar = require('@electron/asar');

const sourceDir = __dirname;
const rootDir = path.dirname(sourceDir);
const outputDir = path.join(rootDir, 'Release');
const releaseDir = path.join(outputDir, 'character-prompt-library');
const programDir = path.join(releaseDir, 'Program');
const userDataDir = path.join(releaseDir, 'UserData');

async function build() {
  const runtimeDir = path.join(sourceDir, 'node_modules', 'electron', 'dist');
  const runtimeExe = path.join(runtimeDir, 'electron.exe');
  await fs.access(runtimeExe);

  await fs.mkdir(releaseDir, { recursive: true });
  // 搬移舊位置的資料,清掉舊的輸出
  const oldDirs = [outputDir, path.join(outputDir, '角色提詞庫')];
  for (const old of oldDirs) {
    const oldUserData = path.join(old, 'UserData');
    if (!(await fs.access(oldUserData).then(() => true, () => false))) continue;
    if (await fs.access(userDataDir).then(() => true, () => false)) {
      throw new Error(`Two UserData folders found, keep only one: ${oldUserData} and ${userDataDir}`);
    }
    await fs.rename(oldUserData, userDataDir);
  }
  for (const name of ['角色提詞庫', 'Program', '角色提詞庫.exe', '角色提詞庫.zip', '角色提詞庫-windows-x64.zip', 'character-prompt-library.zip', path.join('character-prompt-library', '角色提詞庫.exe')]) {
    await fs.rm(path.join(outputDir, name), { recursive: true, force: true });
  }
  const safeRelease = path.resolve(releaseDir) + path.sep;
  if (!path.resolve(programDir).startsWith(safeRelease)) throw new Error('Invalid Program output path');
  await fs.rm(programDir, { recursive: true, force: true });
  await fs.cp(runtimeDir, programDir, { recursive: true });
  await fs.rename(path.join(programDir, 'electron.exe'), path.join(programDir, 'character-prompt-library-runtime.exe'));

  const stagingDir = await fs.mkdtemp(path.join(os.tmpdir(), 'char-vault-app-'));
  try {
    for (const name of ['package.json', 'main.js', 'preload.js', 'index.html']) {
      await fs.copyFile(path.join(sourceDir, name), path.join(stagingDir, name));
    }
    await asar.createPackage(stagingDir, path.join(programDir, 'resources', 'app.asar'));
  } finally {
    await fs.rm(stagingDir, { recursive: true, force: true });
  }

  await fs.mkdir(userDataDir, { recursive: true });
  console.log(`Built Electron runtime: ${path.join(programDir, 'character-prompt-library-runtime.exe')}`);
}

build().catch(error => {
  console.error('Portable build failed:', error.stack || error);
  process.exitCode = 1;
});
