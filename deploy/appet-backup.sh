#!/bin/bash
# Backup do APPET: banco (data.json), fotos/vídeos (uploads) e configuração (.env).
# Guarda 14 cópias diárias + a primeira de cada mês por 6 meses, em /opt/appet/backups (acesso só do root).
set -e
SRC=/opt/appet/server
DST=/opt/appet/backups
mkdir -p "$DST"; chmod 700 "$DST"
STAMP=$(date +%Y%m%d-%H%M)
ARQ="$DST/appet-$STAMP.tar.gz"
cd "$SRC"
ITENS=""; for f in data.json uploads .env; do [ -e "$f" ] && ITENS="$ITENS $f"; done
[ -z "$ITENS" ] && { echo "$(date) nada para copiar"; exit 0; }
tar -czf "$ARQ.tmp" $ITENS && mv "$ARQ.tmp" "$ARQ"
chmod 600 "$ARQ"
# retenção: mantém os 14 mais recentes e o primeiro de cada um dos últimos 6 meses
cd "$DST"
KEEP=$( (ls -1t appet-*.tar.gz | head -14; for m in $(seq 0 5); do mes=$(date -d "-$m month" +%Y%m); ls -1 appet-${mes}*.tar.gz 2>/dev/null | head -1; done) | sort -u)
for f in appet-*.tar.gz; do echo "$KEEP" | grep -qx "$f" || rm -f "$f"; done
echo "$(date) backup ok: $ARQ ($(du -h "$ARQ" | cut -f1))"
