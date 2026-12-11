const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const srcDir = path.join(root, 'extension', 'src');
const distRoot = path.join(root, 'extension', 'dist');

const SHARED_FILES = [
  'hlsDashParser.js',
  'pageHook.js',
  'background.js',
  'content.js',
  'popup.html',
  'popup.css',
  'popup.js',
];

function copyShared(targetDir) {
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(targetDir, 'icons'), { recursive: true });

  for (const file of SHARED_FILES) {
    fs.copyFileSync(path.join(srcDir, file), path.join(targetDir, file));
  }

  for (const icon of ['icon16.png', 'icon48.png', 'icon128.png']) {
    const srcIcon = path.join(srcDir, 'icons', icon);
    if (fs.existsSync(srcIcon)) {
      fs.copyFileSync(srcIcon, path.join(targetDir, 'icons', icon));
    }
  }
}

function buildChromium() {
  const outDir = path.join(distRoot, 'chromium');
  copyShared(outDir);

  const manifest = {
    manifest_version: 3,
    name: 'StreamDM — Video & Download Manager',
    version: '1.0.0',
    description:
      'Detecta vídeos en reproductores HTML5 e iframes incrustados, muestra selector de calidades y envía descargas a StreamDM.',
    icons: {
      16: 'icons/icon16.png',
      48: 'icons/icon48.png',
      128: 'icons/icon128.png',
    },
    permissions: ['webRequest', 'tabs', 'storage', 'cookies', 'contextMenus', 'downloads'],
    host_permissions: ['<all_urls>'],
    background: {
      service_worker: 'background.js',
    },
    action: {
      default_title: 'StreamDM',
      default_popup: 'popup.html',
      default_icon: {
        16: 'icons/icon16.png',
        48: 'icons/icon48.png',
      },
    },
    content_scripts: [
      {
        matches: ['<all_urls>'],
        js: ['pageHook.js'],
        run_at: 'document_start',
        all_frames: true,
        match_about_blank: true,
        world: 'MAIN',
      },
      {
        matches: ['<all_urls>'],
        js: ['content.js'],
        run_at: 'document_start',
        all_frames: true,
        match_about_blank: true,
      },
    ],
    web_accessible_resources: [
      {
        resources: ['pageHook.js'],
        matches: ['<all_urls>'],
      },
    ],
  };

  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  console.log('Built Chromium extension ->', outDir);
}

function buildFirefox() {
  const outDir = path.join(distRoot, 'firefox');
  copyShared(outDir);

  const manifest = {
    manifest_version: 3,
    name: 'StreamDM — Video & Download Manager',
    version: '1.0.0',
    description:
      'Detecta vídeos en reproductores HTML5 e iframes incrustados, muestra selector de calidades y envía descargas a StreamDM.',
    browser_specific_settings: {
      gecko: {
        id: 'streamdm@streamdm.local',
        strict_min_version: '109.0',
      },
    },
    icons: {
      16: 'icons/icon16.png',
      48: 'icons/icon48.png',
      128: 'icons/icon128.png',
    },
    permissions: ['webRequest', 'tabs', 'storage', 'cookies', 'contextMenus', 'downloads'],
    host_permissions: ['<all_urls>'],
    background: {
      scripts: ['hlsDashParser.js', 'background.js'],
    },
    action: {
      default_title: 'StreamDM',
      default_popup: 'popup.html',
      default_icon: {
        16: 'icons/icon16.png',
        48: 'icons/icon48.png',
      },
    },
    content_scripts: [
      {
        matches: ['<all_urls>'],
        js: ['content.js'],
        run_at: 'document_start',
        all_frames: true,
        match_about_blank: true,
      },
    ],
    web_accessible_resources: [
      {
        resources: ['pageHook.js'],
        matches: ['<all_urls>'],
      },
    ],
  };

  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  console.log('Built Firefox extension ->', outDir);
}

buildChromium();
buildFirefox();
