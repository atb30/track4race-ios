@echo off
chcp 65001 >nul
title Track4Race - Flasheo LilyGO T-SIM7670G-S3
cd /d "%~dp0"
echo === Track4Race: compilar y flashear LilyGO T-SIM7670G-S3 ===
where py >nul 2>nul && (set PY=py) || (set PY=python)

echo.
echo Espacio libre en los discos (GB):
powershell -NoProfile -Command "Get-PSDrive -PSProvider FileSystem | Where-Object {$_.Free -gt 0} | ForEach-Object { '  ' + $_.Name + ':  ' + [math]::Round($_.Free/1GB,1) }"

rem Limpia descargas a medias de PlatformIO en C: (solo cache)
if exist "%USERPROFILE%\.platformio\.cache" rmdir /s /q "%USERPROFILE%\.platformio\.cache"
if exist "%USERPROFILE%\.platformio\packages\framework-arduinoespressif32" rmdir /s /q "%USERPROFILE%\.platformio\packages\framework-arduinoespressif32"

rem Usa la unidad con mas espacio libre para el compilador (necesita ~4 GB)
for /f "usebackq delims=" %%D in (`powershell -NoProfile -Command "(Get-PSDrive -PSProvider FileSystem | Where-Object {$_.Free -gt 0} | Sort-Object Free -Descending | Select-Object -First 1).Name"`) do set BESTDRV=%%D
set PLATFORMIO_CORE_DIR=%BESTDRV%:\platformio-core
set TEMP=%BESTDRV%:\platformio-core\tmp
set TMP=%TEMP%
if not exist "%TEMP%" mkdir "%TEMP%"
echo.
echo Compilador en: %PLATFORMIO_CORE_DIR%

echo.
echo [1/3] Comprobando PlatformIO...
%PY% -m pip install -q -U platformio
if errorlevel 1 goto error
echo.
echo [2/3] Compilando y subiendo el firmware (la primera vez descarga el toolchain, varios minutos)...
%PY% -m platformio run -t upload
if errorlevel 1 goto error
echo.
echo [3/3] Firmware instalado. Abriendo monitor serie (Ctrl+C para salir)...
echo      Apunta el IMEI que aparece: es el ID del dispositivo en Track4Race.
timeout /t 3 >nul
%PY% -m platformio device monitor -b 115200
goto fin
:error
echo.
echo *** ERROR. Si pone "No space left": libera espacio (necesita ~4 GB en la unidad indicada arriba).
echo *** Si no detecta la placa: manten pulsado BOOT, pulsa RST, suelta BOOT y vuelve a ejecutar.
:fin
pause
