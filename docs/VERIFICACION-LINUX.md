# Guía de Verificación y Pruebas en Linux

Actualmente **StreamDM** está **probado y verificado en Windows 10/11 (32 y 64 bits)**. La compatibilidad con Linux (`.AppImage`, `.deb`, `.rpm` y ejecución desde código fuente) está implementada en el código y configurada en `electron-builder`, pero **todavía no ha sido validada manualmente en un escritorio Linux real**.

A continuación tienes **3 formas prácticas** de verificar su correcto funcionamiento en Linux, ordenadas de menor a mayor esfuerzo.

---

## Método 1: Verificación automática en la nube con GitHub Actions (sin instalar Linux)

Al subir el repositorio a GitHub, el flujo [`.github/workflows/ci-release.yml`](../.github/workflows/ci-release.yml) incluye el trabajo **`verify-linux`** (`ubuntu-latest`), que comprueba automáticamente:

1. Instalación limpia de dependencias (`npm ci`), generación de iconos y compilación de las extensiones.
2. Ejecución completa de `npm test` en Linux usando el binario Linux de `ffmpeg-static` (descarga multi-segmento, HLS cifrado AES-128 remuxeado a `.mp4`, DASH vídeo+audio y servidor puente).
3. Arranque real de Electron en un servidor gráfico virtual (`xvfb-run -a npx electron . --no-sandbox --smoke-test`) verificando que la API responde `{"ok":true,"app":"StreamDM"}` en `http://127.0.0.1:45821/api/ping`.
4. Empaquetado real de los instaladores **`.AppImage`**, **`.deb`** y **`.rpm`** en `dist/`.

### Cómo ejecutarlo
1. Sube el proyecto a GitHub (`git push`).
2. Entra en tu repositorio → pestaña **Actions** → selecciona la ejecución más reciente → abre **`Verify & Package Linux`**.
3. Si el check está en verde, puedes descargar los artefactos `streamdm-linux` (`.AppImage`, `.deb`, `.rpm`) directamente desde esa misma página para probarlos en cualquier equipo Linux.

---

## Método 2: Probar Linux GUI directamente dentro de Windows con WSL2 (WSLg)

Windows 10 (compilación 19044+) y Windows 11 permiten abrir aplicaciones gráficas Linux directamente en tu escritorio de Windows mediante **WSL2 + WSLg**.

1. Abre PowerShell como Administrador e instala Ubuntu en WSL2:
   ```powershell
   wsl --install -d Ubuntu
   ```
   *(Reinicia el PC si Windows te lo solicita y crea tu usuario/contraseña de Ubuntu).*

2. Dentro de la terminal de Ubuntu, instala Node.js 22 y las librerías gráficas de Electron:
   ```bash
   sudo apt update
   sudo apt install -y curl libgtk-3-0 libnss3 libgbm1 libasound2t64 || \
   sudo apt install -y curl libgtk-3-0 libnss3 libgbm1 libasound2
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
   sudo apt install -y nodejs
   ```

3. Copia el proyecto al sistema de archivos nativo de Linux (para mejor rendimiento) e instala dependencias:
   ```bash
   cp -r "/mnt/c/Users/Stream Plus/.gemini/antigravity/scratch/streamdm" ~/streamdm
   cd ~/streamdm
   rm -rf node_modules dist build-resources
   npm install
   npm run generate:icons
   npm run build:extensions
   ```

4. Ejecuta las pruebas y abre la ventana gráfica real de StreamDM en Linux:
   ```bash
   npm test
   npx electron . --no-sandbox
   ```
   Verás abrirse la interfaz de **StreamDM** ejecutándose nativamente bajo Linux.

---

## Método 3: Prueba en máquina virtual o distribución Linux real (VirtualBox / VMware / Live USB)

Para validar los paquetes instalables finales (`.AppImage`, `.deb`, `.rpm`) generados por GitHub Actions o por `npm run dist:linux`:

### A. Probar el paquete `.deb` (Ubuntu / Debian / Linux Mint / Pop!_OS)
```bash
sudo apt update
sudo apt install ./StreamDM-1.0.0-amd64.deb
streamdm
```
*(O búscalo en el menú de aplicaciones como **StreamDM**).*

### B. Probar el paquete `.rpm` (Fedora / RHEL / openSUSE)
```bash
sudo dnf install ./StreamDM-1.0.0-x86_64.rpm
streamdm
```

### C. Probar el paquete universal `.AppImage` (cualquier distro Linux x64)
```bash
chmod +x StreamDM-1.0.0-x86_64.AppImage
./StreamDM-1.0.0-x86_64.AppImage
```
> **Nota en Ubuntu 22.04 / 24.04+:** las AppImage requieren FUSE 2 (`sudo apt install libfuse2` o `libfuse2t64`). Si el sandbox de Electron da error en kernels con restricción de *unprivileged user namespaces*, prueba `./StreamDM-1.0.0-x86_64.AppImage --no-sandbox`.

---

## 4. Checklist de verificación manual en Linux

Cuando pruebes StreamDM en un escritorio Linux (Método 2 o 3), comprueba estos 7 puntos:

- [ ] **Arribo gráfico e icono:** la ventana principal abre sin errores de consola y el icono en la bandeja del sistema (*System Tray*) aparece en GNOME/KDE/XFCE.
- [ ] **Tests locales (`npm test`):** pasan `6/6` (confirma que el binario `ffmpeg` de Linux incluido en `ffmpeg-static` funciona).
- [ ] **Conexión con extensión:** carga `resources/extensions/chromium` (o `extension/dist/chromium`) en Chrome/Brave/Edge de Linux y verifica que el popup muestra **`Conectado :45821`**.
- [ ] **Captura de reproductor `<iframe>`:** abre un vídeo incrustado, pulsa Play, selecciona una calidad en **↓ Descargar este vídeo** y confirma que se guarda un `.mp4` reproducible en `~/Downloads/StreamDM/Video/`.
- [ ] **Pausa y reanudación:** pausa una descarga directa grande y reanúdala verificando que continúa desde el porcentaje guardado.
- [ ] **Carpeta de descargas y "Abrir archivo":** desde el menú contextual, comprueba que **Abrir carpeta contenedora** y **Abrir archivo** lanzan el gestor de archivos y reproductor de tu distro.
- [ ] **Acciones al finalizar (opcional):** si pruebas *Apagar/Suspender al completar*, verifica que `systemctl poweroff` / `systemctl suspend` tiene permisos en tu sesión de escritorio.
