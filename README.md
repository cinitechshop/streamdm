# StreamDM — Gestor de Descargas Multiplataforma + Extensión para Reproductores Incrustados

**StreamDM** es un gestor de descargas de código abierto inspirado en **Internet Download Manager (IDM)**, diseñado para funcionar en **Windows (32 y 64 bits)** y **Linux**, junto con una extensión Manifest V3 para navegadores (**Chrome, Edge, Brave, Opera, Vivaldi y Firefox**).

A diferencia de gestores que solo leen el enlace de la página HTML (descargando un archivo `.html` de pocos KB), la extensión de StreamDM se inyecta en todos los `<iframe>` incrustados, intercepta las peticiones reales de red junto con sus cabeceras (`Referer`, `Origin`, `Cookie`, `User-Agent`), detecta las resoluciones disponibles (`1080p HD`, `720p HD`, `480p`, etc.) y muestra el botón flotante **↓ Descargar este vídeo** directamente sobre el reproductor.

---

## Características principales

- **Detección en reproductores incrustados (`<iframe>`):** captura streams directos (`.mp4`, `.webm`, `.mkv`), listas **HLS (`.m3u8`, con soporte de cifrado AES-128 y pista de audio separada)** y manifiestos **DASH (`.mpd`)**.
- **Selector de calidades estilo IDM:** botón flotante sobre el reproductor + desplegable numerado de resoluciones + opción **Descargar todo**.
- **Motor multi-segmento (1–16 conexiones):** descarga paralela por rangos HTTP `Range`, con **pausa y reanudación real** persistida en disco.
- **Ensamblado sin pérdida con FFmpeg integrado:** une segmentos HLS/DASH en un `.mp4` limpio sin recodificar (`-c copy -movflags +faststart`).
- **Interfaz de escritorio completa (tema claro y oscuro):** categorías automáticas, ventana de **Estado de descarga** con mapa visual de conexiones, limitador de velocidad global y por descarga, **Programador de colas** (con apagado/suspensión automática al terminar), **Límites de descarga por cuota** (`X MB cada Y horas`), escaneo antivirus opcional y **Grabber** de páginas.

---

## Tabla de compatibilidad

| Plataforma / Navegador | Formato / Versión | Estado |
| --- | --- | --- |
| **Windows 10** (32 bits `x86` y 64 bits `x64`) | Instalador universal `.exe` (`NSIS`) | **Probado y verificado** |
| **Windows 11** (64 bits `x64`) | Instalador universal `.exe` (`NSIS`) | **Probado y verificado** |
| **Linux** (Ubuntu, Debian, Fedora, Arch, etc.) | `.AppImage`, `.deb`, `.rpm` o código fuente | **Implementado — verificación automatizada vía GitHub Actions / pendiente de validación manual en escritorio** |
| **Chrome / Edge / Brave / Opera / Vivaldi** | Extensión Manifest V3 (`chromium`) | **Compatible** |
| **Mozilla Firefox** | Extensión Manifest V3 (`firefox`, 109+) | **Compatible** |

---

## Documentación y manuales

- 📘 **[Manual de instalación y compatibilidad en Windows (10 y 11, 32/64 bits)](docs/INSTALACION-WINDOWS.md)**
- 🧩 **[Manual de instalación y uso de los addons en navegadores](docs/INSTALACION-ADDONS.md)**
- 🐧 **[Guía de verificación y pruebas en Linux](docs/VERIFICACION-LINUX.md)**

---

## Cómo subir este proyecto a GitHub y generar Releases automáticas

El repositorio incluye el flujo automático [`.github/workflows/ci-release.yml`](.github/workflows/ci-release.yml) que ejecuta pruebas en **Ubuntu** y **Windows**, verifica el arranque de Electron en Linux (`Xvfb`) y compila los instaladores de Windows y Linux.

### Opción A: Usando Git desde PowerShell o terminal
1. Crea un repositorio vacío en tu cuenta de GitHub (por ejemplo `streamdm`), sin añadir `README` ni `.gitignore` iniciales.
2. Si no tienes Git instalado en Windows, descárgalo desde [git-scm.com](https://git-scm.com/download/win) o usa **GitHub Desktop**.
3. Inicializa el repositorio local y súbelo:
   ```powershell
   cd "C:\Users\Stream Plus\.gemini\antigravity\scratch\streamdm"
   git init
   git add .
   git commit -m "feat: initial StreamDM release"
   git branch -M main
   git remote add origin https://github.com/cinitechshop/streamdm.git
   git push -u origin main
   ```
4. **Publicar una Release con los instaladores compilados automáticamente:**
   ```powershell
   git tag v1.0.0
   git push origin v1.0.0
   ```
   Al subir una etiqueta `v*`, GitHub Actions compilará y adjuntará automáticamente en **Releases**:
   - `StreamDM-Setup-1.0.0-Win10-Win11-x86-x64.exe` (Windows 10/11 32 y 64 bits)
   - `StreamDM-1.0.0-x86_64.AppImage`, `.deb` y `.rpm` (Linux)
   - `StreamDM-Extensions.zip` (extensiones listas para Chromium y Firefox)

> Recuerda actualizar el campo `"homepage"` en `package.json` con tu usuario real de GitHub si deseas que los metadatos del `.deb`/`.rpm` apunten a tu repositorio.

---

## Compilación manual desde el código fuente

### Requisitos
- **Node.js 18+** (recomendado **Node 22 LTS**).

### Windows
```powershell
npm.cmd install
npm.cmd run generate:icons
npm.cmd run build:extensions
npm.cmd test
npm.cmd start
# Para generar el instalador universal x86 + x64:
npm.cmd run dist:win
```

### Linux
```bash
chmod +x scripts/install-linux.sh
./scripts/install-linux.sh
npm test
npm start
# Para generar .AppImage, .deb y .rpm:
npm run dist:linux
```

---

## Limitaciones técnicas (DRM)

Al igual que IDM o cualquier gestor estándar, **StreamDM no puede descargar contenido cifrado con DRM** (Widevine, PlayReady o FairPlay, utilizado en servicios de suscripción como Netflix, Prime Video, Disney+, etc.). Funciona con vídeos HTML5 directos y streams HLS/DASH sin DRM.

---

## Licencia

Distribuido bajo licencia [MIT](LICENSE).
