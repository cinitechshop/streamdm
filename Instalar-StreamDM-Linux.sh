#!/usr/bin/env bash
set -euo pipefail

BASE_URL="https://github.com/cinitechshop/streamdm/releases/latest/download"
RELEASES_URL="https://github.com/cinitechshop/streamdm/releases/latest"
EXT_URL="${BASE_URL}/StreamDM-Extensions.zip"
MODE="auto"

usage() {
  cat <<'EOF'
Uso: ./Instalar-StreamDM-Linux.sh [opcion]

Descarga e instala el binario oficial compilado de StreamDM para GNU/Linux
sin necesidad de instalar Node.js ni compilar desde el codigo fuente.

Opciones:
  --deb        Descargar e instalar paquete .deb (Ubuntu / Debian / Mint / Pop!_OS)
  --rpm        Descargar e instalar paquete .rpm (Fedora / RHEL / openSUSE)
  --appimage   Descargar AppImage portable en ~/.local/bin/StreamDM.AppImage
  --help       Mostrar esta ayuda

Sin opciones, detecta automaticamente tu distribucion.
EOF
}

for arg in "$@"; do
  case "$arg" in
    --deb) MODE="deb" ;;
    --rpm) MODE="rpm" ;;
    --appimage) MODE="appimage" ;;
    -h|--help) usage; exit 0 ;;
    *)
      echo "[ERROR] Opcion no reconocida: $arg" >&2
      usage
      exit 1
      ;;
  esac
done

download_file() {
  local url="$1"
  local dest="$2"
  rm -f "$dest"
  if command -v curl >/dev/null 2>&1; then
    curl -fL --retry 2 --progress-bar -o "$dest" "$url"
  elif command -v wget >/dev/null 2>&1; then
    wget -O "$dest" "$url"
  else
    echo "[ERROR] Se requiere curl o wget para descargar StreamDM." >&2
    echo "Descarga manualmente desde: $RELEASES_URL" >&2
    exit 1
  fi

  local size
  size=$(wc -c < "$dest" 2>/dev/null || echo 0)
  if [ "$size" -lt 30000000 ]; then
    echo "[ERROR] El archivo descargado parece incompleto ($size bytes)." >&2
    echo "Descargalo manualmente desde: $RELEASES_URL" >&2
    rm -f "$dest"
    exit 1
  fi
}

detect_mode() {
  if [ "$MODE" != "auto" ]; then
    echo "$MODE"
    return
  fi

  if command -v apt-get >/dev/null 2>&1 && command -v dpkg >/dev/null 2>&1; then
    echo "deb"
  elif command -v dnf >/dev/null 2>&1 || command -v zypper >/dev/null 2>&1 || command -v rpm >/dev/null 2>&1; then
    echo "rpm"
  else
    echo "appimage"
  fi
}

install_appimage() {
  local bin_dir="$HOME/.local/bin"
  local app_dir="$HOME/.local/share/applications"
  local appimage_path="$bin_dir/StreamDM.AppImage"
  local url="${BASE_URL}/StreamDM-1.0.0-x86_64.AppImage"

  mkdir -p "$bin_dir" "$app_dir"
  echo "[1/3] Descargando StreamDM AppImage portable..."
  download_file "$url" "$appimage_path"
  chmod +x "$appimage_path"

  echo "[2/3] Creando acceso directo en el menu de aplicaciones..."
  cat > "$app_dir/streamdm.desktop" <<EOF
[Desktop Entry]
Name=StreamDM
Comment=Gestor de descargas multiplataforma
Exec=${appimage_path} %U
Terminal=false
Type=Application
Categories=Network;AudioVideo;
EOF
  chmod +x "$app_dir/streamdm.desktop" 2>/dev/null || true

  echo "[3/3] StreamDM instalado en: $appimage_path"
  echo ""
  echo "Para abrirlo ahora ejecuta:"
  echo "  \"$appimage_path\""
  echo ""
  echo "Extensiones de navegador: $EXT_URL"
}

install_deb() {
  local tmp_deb="/tmp/StreamDM-1.0.0-amd64.deb"
  local url="${BASE_URL}/StreamDM-1.0.0-amd64.deb"

  echo "[1/2] Descargando paquete .deb..."
  download_file "$url" "$tmp_deb"

  echo "[2/2] Instalando paquete .deb (requiere permisos sudo)..."
  if command -v sudo >/dev/null 2>&1; then
    if sudo apt-get update && sudo apt-get install -y "$tmp_deb"; then
      rm -f "$tmp_deb"
      echo "StreamDM instalado correctamente. Puedes abrirlo desde el menu o ejecutando: streamdm"
      echo "Extensiones de navegador: $EXT_URL"
      return
    elif sudo dpkg -i "$tmp_deb" && sudo apt-get install -f -y; then
      rm -f "$tmp_deb"
      echo "StreamDM instalado correctamente. Puedes abrirlo desde el menu o ejecutando: streamdm"
      echo "Extensiones de navegador: $EXT_URL"
      return
    fi
  fi

  echo "[AVISO] No se pudo completar la instalacion con sudo; usando AppImage portable como respaldo..."
  rm -f "$tmp_deb"
  install_appimage
}

install_rpm() {
  local tmp_rpm="/tmp/StreamDM-1.0.0-x86_64.rpm"
  local url="${BASE_URL}/StreamDM-1.0.0-x86_64.rpm"

  echo "[1/2] Descargando paquete .rpm..."
  download_file "$url" "$tmp_rpm"

  echo "[2/2] Instalando paquete .rpm (requiere permisos sudo)..."
  if command -v sudo >/dev/null 2>&1; then
    if command -v dnf >/dev/null 2>&1 && sudo dnf install -y "$tmp_rpm"; then
      rm -f "$tmp_rpm"
      echo "StreamDM instalado correctamente. Puedes abrirlo desde el menu o ejecutando: streamdm"
      echo "Extensiones de navegador: $EXT_URL"
      return
    elif command -v zypper >/dev/null 2>&1 && sudo zypper --non-interactive install -y "$tmp_rpm"; then
      rm -f "$tmp_rpm"
      echo "StreamDM instalado correctamente."
      echo "Extensiones de navegador: $EXT_URL"
      return
    elif command -v rpm >/dev/null 2>&1 && sudo rpm -Uvh "$tmp_rpm"; then
      rm -f "$tmp_rpm"
      echo "StreamDM instalado correctamente."
      echo "Extensiones de navegador: $EXT_URL"
      return
    fi
  fi

  echo "[AVISO] No se pudo completar la instalacion .rpm; usando AppImage portable como respaldo..."
  rm -f "$tmp_rpm"
  install_appimage
}

echo "============================================================================"
echo "  StreamDM - Instalador oficial para GNU/Linux (sin necesidad de Node.js)"
echo "============================================================================"

TARGET=$(detect_mode)
echo "Modo seleccionado: $TARGET"
echo ""

case "$TARGET" in
  deb) install_deb ;;
  rpm) install_rpm ;;
  appimage) install_appimage ;;
  *)
    echo "[ERROR] Modo desconocido: $TARGET" >&2
    exit 1
    ;;
esac
