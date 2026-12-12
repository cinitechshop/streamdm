#!/usr/bin/env bash
set -euo pipefail

echo "=== Instalador de StreamDM para GNU/Linux ==="

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
LOCAL_NODE_DIR="$HOME/.local/share/streamdm/node"
NODE_VERSION="v22.14.0"

download_file() {
  local url="$1"
  local dest="$2"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$url" -o "$dest"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$dest" "$url"
  else
    echo "Error: se necesita curl o wget para descargar Node.js automáticamente."
    exit 1
  fi
}

install_local_node() {
  local uname_arch
  uname_arch="$(uname -m)"
  local node_arch=""
  case "$uname_arch" in
    x86_64|amd64) node_arch="x64" ;;
    aarch64|arm64) node_arch="arm64" ;;
    *)
      echo "Error: arquitectura $uname_arch no soportada para descarga automática de Node.js."
      echo "Instala Node.js >= 18 manualmente desde https://nodejs.org/"
      exit 1
      ;;
  esac

  echo "Node.js no está instalado (o es < 18). Descargando Node.js ${NODE_VERSION} (linux-${node_arch}) en $LOCAL_NODE_DIR ..."
  mkdir -p "$LOCAL_NODE_DIR"
  local tarball="/tmp/node-${NODE_VERSION}-linux-${node_arch}.tar.xz"
  download_file "https://nodejs.org/dist/${NODE_VERSION}/node-${NODE_VERSION}-linux-${node_arch}.tar.xz" "$tarball"
  tar -xJf "$tarball" -C "$LOCAL_NODE_DIR" --strip-components=1
  rm -f "$tarball"
}

NEED_NODE=0
if ! command -v node >/dev/null 2>&1; then
  NEED_NODE=1
else
  NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)"
  if [ "$NODE_MAJOR" -lt 18 ]; then
    NEED_NODE=1
  fi
fi

if [ "$NEED_NODE" -eq 1 ]; then
  if [ ! -x "$LOCAL_NODE_DIR/bin/node" ]; then
    install_local_node
  fi
  export PATH="$LOCAL_NODE_DIR/bin:$PATH"
fi

NODE_BIN="$(command -v node)"
NPM_BIN="$(command -v npm)"
NODE_BIN_DIR="$(dirname "$NODE_BIN")"
echo "Usando Node.js $(node --version) ($NODE_BIN)"

cd "$APP_DIR"
"$NPM_BIN" install
"$NODE_BIN" scripts/ensure-electron.js
"$NODE_BIN" scripts/generate-icons.js
"$NODE_BIN" scripts/build-extensions.js

"$NODE_BIN" -e "const fs=require('fs'); const e=require('electron'); if(!fs.existsSync(e)){ process.exit(1); }"

DESKTOP_FILE="$HOME/.local/share/applications/streamdm.desktop"
mkdir -p "$(dirname "$DESKTOP_FILE")"
cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Name=StreamDM
Comment=Gestor de descargas multi-segmento y vídeos HLS/DASH
Exec=env PATH=$NODE_BIN_DIR:/usr/local/bin:/usr/bin:/bin $NPM_BIN --prefix "$APP_DIR" start -- --no-sandbox
Icon=$APP_DIR/desktop/assets/icon.png
Terminal=false
Type=Application
Categories=Network;FileTransfer;
EOF

echo ""
echo "Instalación completada correctamente."
echo " - Para iniciar StreamDM: cd \"$APP_DIR\" && PATH=\"$NODE_BIN_DIR:\$PATH\" npm start"
echo " - O ábrelo desde tu menú de aplicaciones: StreamDM"
echo " - Extensión Chrome/Edge/Brave: $APP_DIR/extension/dist/chromium"
echo " - Extensión Firefox: $APP_DIR/extension/dist/firefox"
