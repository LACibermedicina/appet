#!/bin/bash
# Restaura um backup do APPET.  Uso: appet-restaurar [arquivo.tar.gz]   (sem argumento: o mais recente)
set -e
DST=/opt/appet/backups; SRC=/opt/appet/server
ARQ=${1:-$(ls -1t $DST/appet-*.tar.gz 2>/dev/null | head -1)}
[ -f "$ARQ" ] || { echo "Backup não encontrado. Disponíveis:"; ls -1t $DST 2>/dev/null | head; exit 1; }
echo "Vou restaurar: $ARQ"; read -r -p "Isso substitui os dados atuais. Digite RESTAURAR para continuar: " c < /dev/tty
[ "$c" = "RESTAURAR" ] || { echo "Cancelado."; exit 1; }
/usr/local/bin/appet-backup >/dev/null 2>&1 || true   # cópia de segurança do estado atual antes
systemctl stop appet
tar -xzf "$ARQ" -C "$SRC"
chown -R "$(stat -c %U $SRC)" "$SRC/data.json" "$SRC/uploads" 2>/dev/null || true
systemctl start appet && echo "✓ Restaurado e app reiniciado."
