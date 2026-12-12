# Manual de Instalación y Compatibilidad en Windows

Este documento detalla los requisitos, compatibilidad y pasos para instalar y usar **StreamDM** en **Windows 10** y **Windows 11**, tanto en sistemas de **32 bits (`x86` / `ia32`)** como de **64 bits (`x64`)**.

---

## 1. Matriz de compatibilidad en Windows

| Sistema operativo | Arquitectura | Instalador compatible | FFmpeg incluido | Estado |
| --- | --- | --- | --- | --- |
| **Windows 10** (v1809 o superior) | **64 bits (`x64`)** | `StreamDM-Setup-1.0.0-Win10-Win11-x86-x64.exe` | FFmpeg 6.1.1 (64 bits) | **Probado y verificado** |
| **Windows 10** (v1809 o superior) | **32 bits (`x86` / `ia32`)** | `StreamDM-Setup-1.0.0-Win10-Win11-x86-x64.exe` | FFmpeg n6.0 (32 bits) | **Probado y verificado** |
| **Windows 11** (todas las ediciones) | **64 bits (`x64`)** | `StreamDM-Setup-1.0.0-Win10-Win11-x86-x64.exe` | FFmpeg 6.1.1 (64 bits) | **Probado y verificado** |

### ¿Cómo funciona el instalador universal?
Un único archivo **`StreamDM-Setup-1.0.0-Win10-Win11-x86-x64.exe`** contiene ambas compilaciones empaquetadas:
- En un Windows de **64 bits** extrae automáticamente `StreamDM.exe` (`x64`) + `ffmpeg.exe` (`x64`).
- En un Windows de **32 bits** extrae automáticamente `StreamDM.exe` (`ia32`) + `ffmpeg.exe` (`ia32`).
- No necesitas instalar Node.js, Python ni FFmpeg por separado.

### Requisitos mínimos
- **Espacio libre en disco:** ~250 MB para la aplicación + espacio suficiente para tus descargas.
- **RAM:** 2 GB mínimo (4 GB recomendados para vídeos HLS/DASH largos).
- **Red:** acceso al puerto local `127.0.0.1:45821` (loopback) para comunicarse con la extensión del navegador.

---

## 2. Pasos de instalación

1. Descarga **[`StreamDM-Setup-1.0.0-Win10-Win11-x86-x64.exe`](https://github.com/cinitechshop/streamdm/releases/latest/download/StreamDM-Setup-1.0.0-Win10-Win11-x86-x64.exe)** desde la sección **[Releases](https://github.com/cinitechshop/streamdm/releases/latest)** de GitHub (o si descargaste el ZIP del repositorio, haz doble clic en `Instalar-StreamDM-Windows.bat` para descargarlo automáticamente).
2. Haz doble clic sobre el archivo `.exe`.
3. **Aviso de Windows SmartScreen (solo la primera vez):**
   Al ser una aplicación de código abierto sin firma comercial de pago (certificado EV), Windows Defender SmartScreen puede mostrar *"Windows protegió su PC"*:
   - Haz clic en **"Más información"**.
   - Haz clic en **"Ejecutar de todas formas"**.
4. Sigue el asistente de instalación en español:
   - Selecciona la carpeta de destino (por defecto `%LOCALAPPDATA%\Programs\StreamDM` o la ruta que prefieras).
   - Pulsa **Instalar**.
5. Al finalizar, el asistente creará:
   - Acceso directo en el **Escritorio** (`StreamDM`).
   - Acceso directo en el **Menú Inicio** (`StreamDM`).
   - Desinstalador en **Configuración → Aplicaciones**.

> **Siguiente paso obligatorio para capturar vídeos del navegador:** instala la extensión siguiendo el [Manual de instalación de addons](INSTALACION-ADDONS.md). Puedes abrir la carpeta de las extensiones con un clic desde **StreamDM → Opciones → Abrir carpeta**.

---

## 3. Estructura de archivos instalados y datos de usuario

Dentro de la carpeta donde instales StreamDM encontrarás:

```text
StreamDM\
├── StreamDM.exe                  # Aplicación principal (x64 o x86 según tu Windows)
└── resources\
    ├── app.asar                  # Código de la interfaz y motor de descargas
    ├── bin\
    │   └── ffmpeg.exe            # FFmpeg emparejado con tu arquitectura
    └── extensions\
        ├── chromium\             # Extensión lista para Chrome / Edge / Brave / Opera
        └── firefox\              # Extensión lista para Firefox
```

Tus descargas y configuración se guardan aparte (no se pierden al actualizar):
- **Descargas por defecto:** `C:\Users\<TuUsuario>\Downloads\StreamDM\` (organizadas en `Video`, `Music`, `Compressed`, `Documents`, `Programs`, `Other`).
- **Configuración, colas e historial:** `%APPDATA%\streamdm\streamdm-data\` (`settings.json`, `downloads.json`, `queues.json`, `usage.json`).

---

## 4. Bandeja del sistema (System Tray), actualización y desinstalación

- **Cerrar la ventana (`X`):** por defecto minimiza StreamDM a la bandeja del sistema (junto al reloj de Windows) para seguir escuchando peticiones de la extensión en `127.0.0.1:45821`. Para cerrarlo por completo haz clic derecho en el icono de la bandeja → **Salir**.
- **Actualizar:** ejecuta el instalador de la nueva versión sobre la instalación existente; tus descargas y ajustes en `%APPDATA%` se conservarán.
- **Desinstalar:** ve a **Configuración de Windows → Aplicaciones → Aplicaciones instaladas → StreamDM → Desinstalar**.

---

## 5. Solución de problemas en Windows

| Problema | Causa probable | Solución |
| --- | --- | --- |
| Windows SmartScreen bloquea el `.exe` | Binario sin certificado comercial EV | Pulsa **Más información → Ejecutar de todas formas**. |
| La extensión dice `App desconectada` | StreamDM no está abierto o usa otro puerto | Abre StreamDM y verifica en **Opciones** que el puerto coincide con el del popup de la extensión (`45821` por defecto). |
| Error `EPERM` / `Acceso denegado` al ensamblar | Un antivirus está bloqueando temporalmente el archivo `.part` | StreamDM reintenta automáticamente; si persiste, añade la carpeta `Downloads\StreamDM` a exclusiones o desactiva temporalmente el análisis en tiempo real al ensamblar archivos grandes. |
| El botón de descarga sobre un vídeo no aparece | No has instalado el addon o no has pulsado Play aún | Instala la extensión siguiendo [INSTALACION-ADDONS.md](INSTALACION-ADDONS.md) y pulsa Play en el reproductor. |
