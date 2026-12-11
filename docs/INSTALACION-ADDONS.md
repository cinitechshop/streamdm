# Manual de Instalación y Uso de los Addons (Extensiones de Navegador)

La extensión de **StreamDM** es la pieza encargada de analizar los reproductores de vídeo (incluidos los incrustados dentro de `<iframe>` externos), capturar el enlace real del stream (`.mp4`, `.m3u8`, `.mpd`) junto con las cookies y cabeceras (`Referer`, `Origin`, `User-Agent`) de tu sesión, y enviarlo a la aplicación de escritorio.

---

## 1. Dónde encontrar los archivos de la extensión

Según cómo hayas obtenido StreamDM, tienes dos formas de acceder a las carpetas `chromium` y `firefox`:

1. **Si ya instalaste StreamDM en Windows (método más rápido):**
   - Abre **StreamDM** → haz clic en **Opciones** (o en el menú superior **Extensión Navegador**).
   - Al final de la ventana verás las rutas exactas de tu PC y dos botones **Abrir carpeta** (uno para Chrome/Edge/Brave/Opera y otro para Firefox).
   - También puedes ir manualmente a `<Carpeta de instalación>\resources\extensions\`.
2. **Si descargaste `StreamDM-Extensions.zip` desde GitHub Releases (o usas el código fuente):**
   - Descomprime `StreamDM-Extensions.zip` en una carpeta fija que **no borres después** (por ejemplo `C:\StreamDM-Extensions\` o `~/StreamDM-Extensions/`).
   - Si usas el repositorio en código fuente, ejecuta primero `npm run build:extensions` (en Windows `npm.cmd run build:extensions`) para generar `extension/dist/chromium` y `extension/dist/firefox`.

> **Importante:** en navegadores Chromium, si borras o mueves la carpeta después de cargarla, la extensión dejará de funcionar. Déjala en su carpeta permanente.

---

## 2. Instalación en Google Chrome, Edge, Brave, Opera y Vivaldi

Todos los navegadores basados en Chromium utilizan exactamente los mismos pasos:

1. Abre la página de extensiones escribiendo en la barra de direcciones según tu navegador:
   - **Google Chrome:** `chrome://extensions`
   - **Microsoft Edge:** `edge://extensions`
   - **Brave:** `brave://extensions`
   - **Opera:** `opera://extensions`
   - **Vivaldi:** `vivaldi://extensions`
2. Activa el interruptor **Modo de desarrollador** (*Developer mode*), situado en la esquina superior derecha (o izquierda en Edge).
3. Haz clic en el botón **Cargar descomprimida** (*Load unpacked*).
4. Selecciona la carpeta **`chromium`** (la que contiene el archivo `manifest.json`).
5. **Recomendado:** haz clic en el icono del puzle (🧩) junto a la barra de direcciones del navegador y **fija (pin) StreamDM** para tener siempre visible el contador de vídeos detectados.

### Uso en ventanas de Incógnito / InPrivate
Si quieres que el botón de descarga funcione también en pestañas privadas:
1. En `chrome://extensions` → **StreamDM** → pulsa **Detalles**.
2. Activa **"Permitir en modo de incógnito"**.

---

## 3. Instalación en Mozilla Firefox (v109 o superior)

### Carga directa (Complemento temporal)
1. Abre Firefox y escribe en la barra de direcciones:
   ```text
   about:debugging#/runtime/this-firefox
   ```
2. Haz clic en **Cargar complemento temporal...** (*Load Temporary Add-on...*).
3. Navega hasta la carpeta **`firefox`** y selecciona el archivo **`manifest.json`** que está dentro.
4. La extensión quedará activa con su icono verde en la barra superior.

> **Nota sobre Firefox estándar:** Firefox desactiva los complementos cargados como "temporales" cuando cierras por completo el navegador (es una restricción de seguridad de Mozilla para extensiones sin firma AMO).
> - **Si quieres que sea permanente en Firefox:** puedes firmar el `.xpi` gratuitamente como complemento no listado (*Self-distributed*) con `web-ext sign` en [addons.mozilla.org/developers](https://addons.mozilla.org/es/developers/), o usar **Firefox Developer Edition / Nightly** con `xpinstall.signatures.required = false` en `about:config`.

---

## 4. Cómo verificar que el addon está conectado a StreamDM

1. Asegúrate de tener abierta la aplicación de escritorio **StreamDM** (en ventana o minimizada en la bandeja del sistema).
2. Haz clic en el icono de **StreamDM** en la barra de tu navegador.
3. En la esquina superior derecha del popup debe aparecer la etiqueta verde **`Conectado :45821`**.
   - Si aparece **`App desconectada`**, inicia StreamDM en tu ordenador o revisa en **Opciones** que ambos usen el mismo puerto (`45821` por defecto).

---

## 5. Cómo usar la extensión para descargar vídeos

### A. Botón flotante sobre el reproductor (estilo IDM)
1. Entra en la página que contiene el reproductor (incluso si es un reproductor incrustado en `<iframe>` de otro dominio).
2. Pulsa **Play** para que el reproductor cargue el manifiesto del vídeo.
3. En la esquina superior derecha del vídeo aparecerá la barra flotante **`↓ Descargar este vídeo`**.
4. Haz clic para desplegar las calidades detectadas (`1. MP4 (HLS) · 1080p HD`, `2. MP4 (HLS) · 720p HD`, etc.) o pulsa **Descargar todo**.
5. Al elegir una calidad, la descarga comenzará en la app de escritorio **StreamDM** con todas las cabeceras reales de tu navegador.

### B. Popup de la barra (si una web tapa el botón flotante)
Algunos reproductores colocan capas transparentes sobre el vídeo. Si no ves el botón flotante, haz clic directamente en el **icono de StreamDM** en la barra del navegador: verás todas las calidades detectadas en la pestaña y en todos sus `<iframe>` para descargar con un clic.

### C. Menú contextual (clic derecho)
Haz clic derecho sobre cualquier enlace de descarga, vídeo o marco → **Descargar con StreamDM**.

### D. Opciones rápidas dentro del popup
- **Mostrar botón flotante sobre el reproductor:** activa o desactiva la barra flotante sobre `<video>`.
- **Interceptar descargas del navegador:** cuando está activado y StreamDM está abierto, redirige automáticamente descargas directas (`.zip`, `.rar`, `.exe`, `.mp4`, `.mkv`, `.pdf`, etc.) hacia el motor multi-segmento de StreamDM.
- **Puerto StreamDM:** debe coincidir con el puerto configurado en **Opciones** de la app de escritorio (`45821`).

---

## 6. Permisos solicitados por el addon y privacidad

| Permiso | Para qué se usa |
| --- | --- |
| `webRequest` + `<all_urls>` | Detectar URLs reales de vídeo (`.mp4`, `.m3u8`, `.mpd`) y leer cabeceras `Referer`/`Origin`/`User-Agent` dentro de reproductores `<iframe>`. |
| `cookies` | Enviar las cookies de sesión del sitio a tu app local StreamDM cuando un servidor de vídeo las exige para descargar. |
| `tabs` / `storage` | Mantener la lista de vídeos detectados por pestaña y guardar tus preferencias locales (`puerto`, `botón flotante`). |
| `contextMenus` | Añadir la opción **Descargar con StreamDM** al menú contextual. |
| `downloads` | Solo se utiliza si activas manualmente la intercepción de descargas del navegador o el respaldo directo cuando la app está cerrada. |

**Privacidad:** la extensión **no envía ningún dato a servidores externos ni telemetría**. Toda la comunicación ocurre exclusivamente entre tu navegador y `http://127.0.0.1:45821` en tu propio equipo.

---

## 7. Solución de problemas de la extensión

| Síntoma | Causa | Qué hacer |
| --- | --- | --- |
| El desplegable dice *"Pulsa Play en el vídeo para capturar el stream..."* | El reproductor aún no ha solicitado el `.m3u8`/`.mp4` por red | Dale al **Play** unos segundos y vuelve a abrir el desplegable o pulsa `↻`. |
| Aparece `App desconectada` | StreamDM cerrado o bloqueado | Abre StreamDM en Windows/Linux y comprueba el puerto en **Opciones**. |
| El vídeo no aparece en ninguna calidad (ej. Netflix, Prime Video, Disney+) | Contenido protegido por **DRM** (Widevine/PlayReady/FairPlay) | Ninguna extensión ni IDM puede descifrar streams DRM en el navegador. |
| El botón flotante desapareció tras pulsar `✕` | Se oculta temporalmente durante 60 segundos en esa página | Recarga la pestaña o usa el icono de StreamDM en la barra del navegador. |
