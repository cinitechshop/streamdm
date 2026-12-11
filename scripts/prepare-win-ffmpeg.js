const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { spawnSync } = require('child_process');

const IA32_URL = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffmpeg-win32-ia32.gz';

async function downloadAndGunzip(url, destPath) {
  const tmpPath = `${destPath}.tmp`;
  console.log(`Downloading 32-bit FFmpeg from ${url} ...`);
  const resp = await fetch(url, { redirect: 'follow' });
  if (!resp.ok || !resp.body) {
    throw new Error(`Failed to download 32-bit FFmpeg: HTTP ${resp.status}`);
  }
  const nodeStream = Readable.fromWeb(resp.body);
  await pipeline(nodeStream, zlib.createGunzip(), fs.createWriteStream(tmpPath));
  fs.renameSync(tmpPath, destPath);
}

function verifyBinary(binPath, label) {
  const res = spawnSync(binPath, ['-version'], { windowsHide: true, encoding: 'utf8' });
  if (res.status !== 0) {
    throw new Error(`${label} FFmpeg failed (-version exited ${res.status}): ${res.stderr || ''}`);
  }
  const firstLine = (res.stdout || '').split(/\r?\n/)[0];
  console.log(`[OK] ${label}: ${firstLine}`);
}

async function main() {
  const root = path.resolve(__dirname, '..');
  const x64Dir = path.join(root, 'build-resources', 'ffmpeg', 'x64');
  const ia32Dir = path.join(root, 'build-resources', 'ffmpeg', 'ia32');
  fs.mkdirSync(x64Dir, { recursive: true });
  fs.mkdirSync(ia32Dir, { recursive: true });

  const x64Src = require('ffmpeg-static');
  if (!x64Src || !fs.existsSync(x64Src)) {
    throw new Error(`ffmpeg-static binary not found at ${x64Src}`);
  }
  const x64Dest = path.join(x64Dir, 'ffmpeg.exe');
  fs.copyFileSync(x64Src, x64Dest);

  const ia32Dest = path.join(ia32Dir, 'ffmpeg.exe');
  const minBytes = 10 * 1024 * 1024;
  if (!fs.existsSync(ia32Dest) || fs.statSync(ia32Dest).size <= minBytes) {
    await downloadAndGunzip(IA32_URL, ia32Dest);
  } else {
    console.log('32-bit FFmpeg already cached at', ia32Dest);
  }

  verifyBinary(x64Dest, 'x64');
  verifyBinary(ia32Dest, 'ia32');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
