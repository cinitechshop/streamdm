#!/usr/bin/env bash
set -euo pipefail

echo "=== Instalador de StreamDM para Linux ==="

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (>= 18) es obligatorio. Instálalo con tu gestor de paquetes (apt/dnf/pacman) o nvm."
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

cd "$APP_DIR"
npm install
npm run generate:icons
npm run build:extensions

DESKTOP_FILE="$HOME/.local/share/applications/streamdm.desktop"
mkdir -p "$(dirname "$DESKTOP_FILE")"
cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Name=StreamDM
Comment=Gestor de descargas multi-segmento y vídeos HLS/DASH
Exec=npm --prefix "$APP_DIR" start
Icon=$APP_DIR/desktop/assets/icon.png
Terminal=false
Type=Application
Categories=Network;FileTransfer;
EOF

echo ""
echo "Instalación completada."
echo " - Para iniciar StreamDM: cd \"$APP_DIR\" && npm start"
echo " - Extensión Chrome/Edge/Brave: $APP_DIR/extension/dist/chromium"
echo " - Extensión Firefox: $APP_DIR/extension/dist/firefox"
echo " - Para generar AppImage / .deb / .rpm: npm run dist:linux"
