const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

/**
 * Resolves the bundled ffmpeg-static binary (handling electron asar unpacked)
 * or falls back to system `ffmpeg` on PATH.
 */
function resolveFfmpegPath() {
  const binName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  if (process.platform === 'linux') {
    for (const sysPath of ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg']) {
      if (fs.existsSync(sysPath)) {
        return sysPath;
      }
    }
  }
  if (process.resourcesPath) {
    const extraResBin = path.join(process.resourcesPath, 'bin', binName);
    if (fs.existsSync(extraResBin)) {
      return extraResBin;
    }
  }
  try {
    let bin = require('ffmpeg-static');
    if (bin) {
      if (bin.includes('app.asar') && !bin.includes('app.asar.unpacked')) {
        const unpacked = bin.replace('app.asar', 'app.asar.unpacked');
        if (fs.existsSync(unpacked)) {
          bin = unpacked;
        }
      }
      if (fs.existsSync(bin)) {
        return bin;
      }
    }
  } catch {
    // Fallback to system ffmpeg
  }
  return binName;
}

function escapeConcatPath(p) {
  // FFmpeg concat demuxer requires forward slashes or escaped backslashes and escaped single quotes
  return p.replace(/\\/g, '/').replace(/'/g, "'\\''");
}

function runFfmpeg(args, { onProgress, signal, ffmpegBin } = {}) {
  const ffmpegPath = ffmpegBin || resolveFfmpegPath();
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderr = '';
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      stderr += text;
      if (stderr.length > 16384) {
        stderr = stderr.slice(-16384);
      }
      if (onProgress) {
        onProgress(text);
      }
    });

    const onAbort = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    child.on('error', (err) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(new Error(`FFmpeg error (${ffmpegPath}): ${err.message}`));
    });

    child.on('close', (code, sig) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`FFmpeg exited with code ${code} (signal ${sig || 'none'}): ${stderr.trim().slice(-600)}`));
      }
    });
  });
}

/**
 * Remuxes downloaded media files (TS concat list, single file, or separate video+audio)
 * into a faststart MP4 container without re-encoding.
 */
async function remuxToMp4({
  inputPath,
  concatListPath,
  audioPath,
  audioConcatListPath,
  outputPath,
  isTs = false,
  onProgress,
  signal,
}) {
  const buildArgs = (useAdtsBsf, useFaststart = true) => {
    const args = ['-y', '-hide_banner', '-loglevel', 'warning'];

    if (concatListPath) {
      args.push('-f', 'concat', '-safe', '0', '-i', concatListPath);
    } else if (inputPath) {
      args.push('-i', inputPath);
    } else {
      throw new Error('remuxToMp4 requires inputPath or concatListPath');
    }

    if (audioConcatListPath) {
      args.push('-f', 'concat', '-safe', '0', '-i', audioConcatListPath);
    } else if (audioPath) {
      args.push('-i', audioPath);
    }

    if (audioPath || audioConcatListPath) {
      args.push('-map', '0:v:0?', '-map', '1:a:0?');
    }

    args.push('-c', 'copy');
    if (useAdtsBsf) {
      args.push('-bsf:a', 'aac_adtstoasc');
    }
    if (useFaststart) {
      args.push('-movflags', '+faststart');
    }
    args.push(outputPath);
    return args;
  };

  try {
    await runFfmpeg(buildArgs(false, true), { onProgress, signal });
  } catch (err) {
    const msg = String(err.message || '');
    if (isTs && /aac_adtstoasc|ADTS/i.test(msg)) {
      await runFfmpeg(buildArgs(true, true), { onProgress, signal });
      return;
    }
    if (/signal SIG/i.test(msg)) {
      try {
        await runFfmpeg(buildArgs(false, false), { onProgress, signal });
        return;
      } catch (retryErr) {
        const sysFfmpeg = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
        if (resolveFfmpegPath() !== sysFfmpeg) {
          await runFfmpeg(buildArgs(false, true), { onProgress, signal, ffmpegBin: sysFfmpeg });
          return;
        }
        throw retryErr;
      }
    }
    throw err;
  }
}

/**
 * Writes an FFmpeg concat demuxer file from an array of absolute segment paths.
 */
function writeConcatFile(concatPath, filePaths) {
  const lines = filePaths.map((p) => `file '${escapeConcatPath(path.resolve(p))}'`);
  fs.writeFileSync(concatPath, lines.join('\n') + '\n', 'utf8');
}

module.exports = {
  resolveFfmpegPath,
  runFfmpeg,
  remuxToMp4,
  writeConcatFile,
};
