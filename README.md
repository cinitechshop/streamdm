# StreamDM — Gestor de Descargas Multiplataforma + Extensión para Reproductores Incrustados

**StreamDM** es un gestor de descargas de código abierto inspirado en **Internet Download Manager (IDM)**, diseñado para funcionar en **Windows (32 y 64 bits)** y **Linux**, junto con una extensión Manifest V3 para navegadores (**Chrome, Edge, Brave, Opera, Vivaldi y Firefox**).

A diferencia de gestores que solo leen el enlace de la página HTML (descargando un archivo `.html` de pocos KB), la extensión de StreamDM se inyecta en todos los `<iframe>` incrustados, intercepta las peticiones reales de red junto con sus cabeceras (`Referer`, `Origin`, `Cookie`, `User-Agent`), detecta las resoluciones disponibles (`1080p HD`, `720p HD`, `480p`, etc.) y muestra el botón flotante **↓ Descargar este vídeo** directamente sobre el reproductor.

---

## Descargar StreamDM (Instaladores listos para usar)

Descarga directamente el ejecutable o paquete para tu sistema operativo **(no necesitas instalar Node.js)**:

| Sistema operativo | Formato | Descarga directa |
| --- | --- | --- |
| **Windows 10 / 11** (`32` y `64` bits) | Instalador universal `.exe` (`NSIS`) | [Descargar StreamDM-Setup-1.0.0-Win10-Win11-x86-x64.exe](https://github.com/cinitechshop/streamdm/releases/latest/download/StreamDM-Setup-1.0.0-Win10-Win11-x86-x64.exe) |
| **Linux** (Ubuntu, Debian, Mint, Pop!_OS) | Paquete `.deb` (`amd64`) | [Descargar StreamDM-1.0.0-amd64.deb](https://github.com/cinitechshop/streamdm/releases/latest/download/StreamDM-1.0.0-amd64.deb) |
| **Linux** (Portable universal, cualquier distro) | `.AppImage` (`x86_64`) | [Descargar StreamDM-1.0.0-x86_64.AppImage](https://github.com/cinitechshop/streamdm/releases/latest/download/StreamDM-1.0.0-x86_64.AppImage) |
| **Linux** (Fedora, RHEL, openSUSE) | Paquete `.rpm` (`x86_64`) | [Descargar StreamDM-1.0.0-x86_64.rpm](https://github.com/cinitechshop/streamdm/releases/latest/download/StreamDM-1.0.0-x86_64.rpm) |
| **Extensiones de navegador** (Chrome / Edge / Brave / Opera / Firefox) | Paquete `.zip` | [Descargar StreamDM-Extensions.zip](https://github.com/cinitechshop/streamdm/releases/latest/download/StreamDM-Extensions.zip) |

Ver todos los lanzamientos: **[Releases de StreamDM](https://github.com/cinitechshop/streamdm/releases/latest)**

> [!NOTE]
> El botón verde **Code → Download ZIP** de GitHub solo descarga el código fuente porque GitHub prohíbe alojar archivos mayores a 100 MB dentro del repositorio (los instaladores pesan entre 107 MB y 213 MB).
> Si ya descargaste el ZIP del código fuente y quieres instalar el programa compilado en 1 clic sin usar Node.js:
> - **En Windows:** haz doble clic en **`Instalar-StreamDM-Windows.bat`** (descarga y abre el `.exe` oficial).
> - **En Linux:** ejecuta **`bash Instalar-StreamDM-Linux.sh`** (detecta tu distro e instala el `.deb`, `.rpm` o `.AppImage` oficial).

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
| **Linux** (Ubuntu, Debian, Fedora, Arch, etc.) | `.AppImage`, `.deb`, `.rpm` o código fuente | **Compilado y verificado en CI (.deb, .AppImage, .rpm)** |
| **Chrome / Edge / Brave / Opera / Vivaldi** | Extensión Manifest V3 (`chromium`) | **Compatible** |
| **Mozilla Firefox** | Extensión Manifest V3 (`firefox`, 109+) | **Compatible** |

---

## Documentación y manuales

- 📘 **[Manual de instalación y compatibilidad en Windows (10 y 11, 32/64 bits)](docs/INSTALACION-WINDOWS.md)**
- 🧩 **[Manual de instalación y uso de los addons en navegadores](docs/INSTALACION-ADDONS.md)**
- 🐧 **[Guía de verificación y pruebas en Linux](docs/VERIFICACION-LINUX.md)**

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
