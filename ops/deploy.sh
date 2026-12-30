#!/bin/bash
# Põe no ar o que está em /home/kargo. O GitHub roda isto a cada push na master; à mão: bash ops/deploy.sh
set -e
cd "$(dirname "$0")/.."

export NVM_DIR="$HOME/.nvm"
if [ -s "$NVM_DIR/nvm.sh" ]; then . "$NVM_DIR/nvm.sh"; fi

if [ ! -f backend/.env ]; then
  echo "Falta o arquivo $PWD/backend/.env (copie de backend/.env.example e preencha)."
  exit 1
fi

npm run setup
npm run build

# ao receber o aviso para parar, o servidor grava todos os mundos antes de sair (ver kill_timeout em ecosystem.config.js).
# As mudanças do banco ele mesmo aplica ao ligar
pm2 startOrReload ecosystem.config.js --update-env
pm2 save

PORT=$(sed -n 's/^PORT=\([0-9]\+\).*/\1/p' backend/.env | tail -1)
for _ in $(seq 1 30); do
  if curl -fs "http://127.0.0.1:${PORT:-3002}/api/health" > /dev/null; then
    echo "No ar."
    exit 0
  fi
  sleep 1
done
echo "O servidor não respondeu. As últimas linhas dele:"
pm2 logs kargo --lines 40 --nostream
exit 1
