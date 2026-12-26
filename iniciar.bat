@echo off
setlocal
cd /d "%~dp0"
title Garita

where node >nul 2>nul
if errorlevel 1 goto sinnode
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 20 ? 0 : 1)"
if errorlevel 1 goto viejo

rem Solo se instala la primera vez o cuando cambia package-lock.json.
node -e "const f=require('fs');process.exit(f.readFileSync('package-lock.json').equals(f.readFileSync('node_modules/.garita-lock'))?0:1)" >nul 2>nul
if not errorlevel 1 goto conversor
echo.
echo Instalando lo que necesita Garita. Puede tardar unos minutos...
echo.
call npm install --no-audit --no-fund
if errorlevel 1 goto fallo
node -e "require('fs').copyFileSync('package-lock.json','node_modules/.garita-lock')"

:conversor
if not exist "node_modules\ffmpeg-static\install.js" goto arrancar
node -e "const p=require('ffmpeg-static');if(require('child_process').spawnSync(p,['-version']).status===0)process.exit(0);require('fs').rmSync(p,{force:true});process.exit(1)" >nul 2>nul
if not errorlevel 1 goto arrancar
echo Bajando el conversor de video...
node node_modules\ffmpeg-static\install.js

:arrancar
node server\index.js --abrir
echo.
echo Garita se cerro.
pause
exit /b

:sinnode
echo.
echo Falta instalar Node.js.
echo Bajalo de https://nodejs.org (boton "LTS"), instalalo y volve a abrir este archivo.
echo.
pause
exit /b 1

:viejo
echo.
echo Tu version de Node.js es muy vieja. Garita necesita la 20 o mas nueva.
echo Bajala de https://nodejs.org (boton "LTS"), instalala y volve a abrir este archivo.
echo.
pause
exit /b 1

:fallo
echo.
echo No se pudo instalar. Revisa que haya internet y volve a abrir este archivo.
echo.
pause
exit /b 1
