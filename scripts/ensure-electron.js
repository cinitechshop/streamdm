/**
 * Ensures Electron and ffmpeg-static binaries are extracted and executable,
 * working around Node.js v26+ extract-zip hangs in electron/install.js.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

function getPlatformPath(platform) {
  if (platform === 'darwin' || platform === 'mas') return 'Electron.app/Contents/MacOS/Electron';
  if (platform === 'win32') return 'electron.exe';
  return 'electron';
}

function isElectronReady(electronDir, platformPath) {
  try {
    const { version } = require(path.join(electronDir, 'package.json'));
    const distVer = fs.readFileSync(path.join(electronDir, 'dist', 'version'), 'utf8').replace(/^v/, '').trim();
    const pathTxt = fs.readFileSync(path.join(electronDir, 'path.txt'), 'utf8').trim();
    const exePath = path.join(electronDir, 'dist', platformPath);
    return distVer === version && pathTxt === platformPath && fs.existsSync(exePath);
  } catch {
    return false;
  }
}

function extractZipNative(zipPath, destDir) {
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });

  if (process.platform === 'win32') {
    const res = spawnSync(
      'powershell',
      ['-NoProfile', '-Command', `Expand-Archive -Path '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`],
      { stdio: 'inherit', windowsHide: true }
    );
    if (res.status !== 0) {
      throw new Error(`PowerShell Expand-Archive failed with code ${res.status}`);
    }
    return;
  }

  // Linux / macOS: prefer unzip, fallback to python3 zipfile or ditto
  let res = spawnSync('unzip', ['-qo', zipPath, '-d', destDir], { stdio: 'inherit' });
  if (res.status === 0) return;

  if (process.platform === 'darwin') {
    res = spawnSync('ditto', ['-x', '-k', zipPath, destDir], { stdio: 'inherit' });
    if (res.status === 0) return;
  }

  for (const py of ['python3', 'python']) {
    res = spawnSync(
      py,
      ['-c', 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', zipPath, destDir],
      { stdio: 'inherit' }
    );
    if (res.status === 0) return;
  }

  throw new Error('Could not extract Electron zip (missing unzip and python3)');
}

async function ensureElectron(rootDir) {
  if (process.env.ELECTRON_SKIP_BINARY_DOWNLOAD) return;
  const electronDir = path.join(rootDir, 'node_modules', 'electron');
  if (!fs.existsSync(path.join(electronDir, 'package.json'))) return;

  const platform = process.env.npm_config_platform || os.platform();
  const arch = process.env.npm_config_arch || os.arch();
  const platformPath = getPlatformPath(platform);

  if (isElectronReady(electronDir, platformPath)) {
    const exePath = path.join(electronDir, 'dist', platformPath);
    if (platform !== 'win32') {
      try { fs.chmodSync(exePath, 0o755); } catch {}
    }
    return;
  }

  const { version } = require(path.join(electronDir, 'package.json'));
  const { downloadArtifact } = require(path.join(rootDir, 'node_modules', '@electron', 'get'));

  console.log(`Ensuring Electron v${version} (${platform}-${arch})...`);
  const zipPath = await downloadArtifact({
    version,
    artifactName: 'electron',
    platform,
    arch,
  });

  const distDir = path.join(electronDir, 'dist');
  extractZipNative(zipPath, distDir);

  const srcTypeDef = path.join(distDir, 'electron.d.ts');
  if (fs.existsSync(srcTypeDef)) {
    try { fs.renameSync(srcTypeDef, path.join(electronDir, 'electron.d.ts')); } catch {}
  }

  fs.writeFileSync(path.join(electronDir, 'path.txt'), platformPath, 'utf8');
  if (!fs.existsSync(path.join(distDir, 'version'))) {
    fs.writeFileSync(path.join(distDir, 'version'), `v${version}`, 'utf8');
  }

  const exePath = path.join(distDir, platformPath);
  if (platform !== 'win32' && fs.existsSync(exePath)) {
    fs.chmodSync(exePath, 0o755);
  }
  console.log('Electron binary ready:', exePath);
}

function ensureFfmpeg(rootDir) {
  const ffPkgDir = path.join(rootDir, 'node_modules', 'ffmpeg-static');
  if (!fs.existsSync(ffPkgDir)) return;
  try {
    let bin = require(ffPkgDir);
    if (!bin || !fs.existsSync(bin)) {
      console.log('Installing ffmpeg-static binary...');
      spawnSync(process.execPath, [path.join(ffPkgDir, 'install.js')], {
        cwd: ffPkgDir,
        stdio: 'inherit',
      });
      bin = require(ffPkgDir);
    }
    if (bin && fs.existsSync(bin) && process.platform !== 'win32') {
      fs.chmodSync(bin, 0o755);
    }
  } catch (err) {
    console.warn('Warning checking ffmpeg-static:', err.message);
  }
}

async function main() {
  const rootDir = path.resolve(__dirname, '..');
  await ensureElectron(rootDir);
  ensureFfmpeg(rootDir);
}

main().catch((err) => {
  console.error('ensure-electron failed:', err);
  process.exit(1);
});
