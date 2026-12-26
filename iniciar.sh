#!/bin/sh
# Arranca Garita en Mac o Linux.
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "Falta instalar Node.js. Bajalo de https://nodejs.org (versión LTS) y volvé a ejecutar este archivo."
  exit 1
fi
if ! node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 20 ? 0 : 1)"; then
  echo "Tu versión de Node.js es muy vieja. Garita necesita la 20 o más nueva: https://nodejs.org"
  exit 1
fi
# Solo se instala la primera vez o cuando cambia package-lock.json.
if ! node -e "const f=require('fs');process.exit(f.readFileSync('package-lock.json').equals(f.readFileSync('node_modules/.garita-lock'))?0:1)" 2>/dev/null; then
  echo "Instalando lo que necesita Garita. Puede tardar unos minutos..."
  if ! npm install --no-audit --no-fund; then
    echo "No se pudo instalar. Revisá que haya internet y volvé a intentar."
    exit 1
  fi
  node -e "require('fs').copyFileSync('package-lock.json','node_modules/.garita-lock')"
fi
if [ -f node_modules/ffmpeg-static/install.js ] && ! node -e "const p=require('ffmpeg-static');if(require('child_process').spawnSync(p,['-version']).status===0)process.exit(0);require('fs').rmSync(p,{force:true});process.exit(1)" 2>/dev/null; then
  echo "Bajando el conversor de video..."
  node node_modules/ffmpeg-static/install.js || true
fi
exec node server/index.js --abrir
