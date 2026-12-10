#!/bin/bash
# Резервная копия данных «Волны» (база + вложения) из docker-тома.
# Запуск: ./backup.sh /путь/для/бэкапов
set -euo pipefail

DEST="${1:-./backups}"
mkdir -p "$DEST"
STAMP=$(date +%Y-%m-%d-%H%M)
FILE="$DEST/volna-$STAMP.tar.gz"

docker run --rm \
  -v volna-data:/data:ro \
  -v "$(cd "$DEST" && pwd)":/backup \
  alpine tar -czf "/backup/volna-$STAMP.tar.gz" -C /data .

echo "Готово: $FILE"
echo "Восстановление: docker run --rm -v volna-data:/data -v \$(pwd):/backup alpine sh -c 'tar -xzf /backup/volna-...tar.gz -C /data'"
