@echo off
setlocal EnableExtensions

title Instalador oficial de StreamDM (Windows 10 / 11 - 32 y 64 bits)

set "URL=https://github.com/cinitechshop/streamdm/releases/latest/download/StreamDM-Setup-1.0.0-Win10-Win11-x86-x64.exe"
set "OUT_FILE=%TEMP%\StreamDM-Setup-1.0.0-Win10-Win11-x86-x64.exe"
set "RELEASES_URL=https://github.com/cinitechshop/streamdm/releases/latest"

echo ============================================================================
echo   StreamDM - Descarga e instalacion oficial para Windows (32 y 64 bits)
echo ============================================================================
echo.
echo [1/3] Descargando el instalador universal (.exe) desde GitHub Releases...
echo       Origen: %URL%
echo.

if exist "%OUT_FILE%" del /f /q "%OUT_FILE%" >nul 2>&1

where curl.exe >nul 2>&1
if %ERRORLEVEL% EQU 0 (
    curl.exe -fL --retry 2 --progress-bar -o "%OUT_FILE%" "%URL%"
)

if not exist "%OUT_FILE%" (
    echo Reintentando descarga con PowerShell...
    powershell -NoProfile -ExecutionPolicy Bypass -Command "try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing -Uri '%URL%' -OutFile '%OUT_FILE%' } catch { exit 1 }"
)

if not exist "%OUT_FILE%" goto :download_error

for %%A in ("%OUT_FILE%") do set "FILE_SIZE=%%~zA"
if not defined FILE_SIZE goto :download_error
if %FILE_SIZE% LSS 50000000 goto :download_error

echo.
echo [2/3] Descarga completada correctamente (%FILE_SIZE% bytes).
echo.
echo [3/3] Iniciando el asistente de instalacion de StreamDM...
echo       NOTA: Si aparece Windows SmartScreen ("Windows protegio su PC"),
echo             pulsa "Mas informacion" y luego "Ejecutar de todas formas".
echo.

start "" "%OUT_FILE%"
echo El instalador se ha iniciado. Puedes cerrar esta ventana.
timeout /t 4 >nul
exit /b 0

:download_error
echo.
echo [ERROR] No se pudo descargar el instalador automaticamente.
echo Verifica tu conexion a Internet o descargalo manualmente desde:
echo   %RELEASES_URL%
echo.
pause
exit /b 1
