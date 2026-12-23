#!/usr/bin/env bash
# 拾光随手记 · 数据备份
#
# 用法（在项目根目录执行）：
#   bash scripts/backup.sh
#   DATA_DIR=/vol1/1000/docker/suishouji/data DEST=/vol2/backup/suishouji bash scripts/backup.sh
#
# 参数（都可用环境变量覆盖）：
#   DATA_DIR  要备份的数据目录，默认 ./data
#   DEST      备份放到哪，默认 ./backups（建议指到另一块盘 / 网盘同步目录）
#   KEEP      保留最近几份，默认 7
#
# 特点：打完立刻校验包可读、写一份 sha256、按份数轮转、跳过 logs 目录。
# 建议挂到 NAS 计划任务里每天凌晨跑一次（见 README「备份与恢复」）。

set -euo pipefail

DATA_DIR="${DATA_DIR:-./data}"
DEST="${DEST:-./backups}"
KEEP="${KEEP:-7}"

if [ ! -d "$DATA_DIR" ]; then
  echo "[backup] 数据目录不存在：$DATA_DIR" >&2
  exit 1
fi

# 关键文件在不在，提前拦一下，免得备出一个空包还以为成功了
for f in secret.key users.json; do
  if [ ! -e "$DATA_DIR/$f" ]; then
    echo "[backup] 警告：$DATA_DIR/$f 不存在，这个目录可能不是数据目录" >&2
  fi
done

mkdir -p "$DEST"

STAMP="$(date +%Y%m%d-%H%M%S)"
NAME="suishouji-data-$STAMP.tar.gz"
ARCHIVE="$DEST/$NAME"

# logs 只是运行日志，体积会一直长，不备份
tar -czf "$ARCHIVE" -C "$DATA_DIR" --exclude=./logs .

# 立刻自检：能完整列出目录才算写成功
if ! tar -tzf "$ARCHIVE" >/dev/null 2>&1; then
  echo "[backup] 校验失败，删掉这个坏包：$ARCHIVE" >&2
  rm -f "$ARCHIVE"
  exit 1
fi

if command -v sha256sum >/dev/null 2>&1; then
  SUM="$(sha256sum "$ARCHIVE" | cut -d' ' -f1)"
else
  SUM="$(shasum -a 256 "$ARCHIVE" | cut -d' ' -f1)"
fi
printf '%s  %s\n' "$SUM" "$NAME" > "$ARCHIVE.sha256"

SIZE="$(du -h "$ARCHIVE" | cut -f1)"
printf '%s  %s  %s  %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$SIZE" "$NAME" "$SUM" >> "$DEST/backup.log"

# 只留最近 KEEP 份（含 .sha256 一起删）
ls -1t "$DEST"/suishouji-data-*.tar.gz 2>/dev/null | tail -n +"$((KEEP + 1))" | while read -r old; do
  rm -f "$old" "$old.sha256"
  echo "[backup] 轮转删除旧包：$(basename "$old")"
done

echo "[backup] 完成：$ARCHIVE（$SIZE）"
