#!/usr/bin/env bash
# 拾光随手记 · 从备份包恢复（默认只解到临时目录，用来做恢复演练）
#
# 用法：
#   bash scripts/restore.sh backups/suishouji-data-20261223-033000.tar.gz
#   bash scripts/restore.sh backups/xxx.tar.gz ./data-restore     # 指定解到哪
#
# 真正的恢复不要直接覆盖生产的 data 目录，按末尾「真恢复」五步走。

set -euo pipefail

ARCHIVE="${1:-}"
TARGET="${2:-./data-restore}"

if [ -z "$ARCHIVE" ]; then
  echo "用法: bash scripts/restore.sh 备份包.tar.gz [解到哪个目录]" >&2
  echo "例:   bash scripts/restore.sh backups/suishouji-data-20261223-033000.tar.gz" >&2
  exit 1
fi

if [ ! -f "$ARCHIVE" ]; then
  echo "[restore] 找不到备份包：$ARCHIVE" >&2
  exit 1
fi

# 1) 有 sha256 就先按它校验，包被改过 / 拷坏了一律不往下走
if [ -f "$ARCHIVE.sha256" ]; then
  if command -v sha256sum >/dev/null 2>&1; then
    ( cd "$(dirname "$ARCHIVE")" && sha256sum -c "$(basename "$ARCHIVE").sha256" )
  else
    ( cd "$(dirname "$ARCHIVE")" && shasum -a 256 -c "$(basename "$ARCHIVE").sha256" )
  fi
else
  echo "[restore] 没找到 .sha256，改用 gzip 完整性校验"
fi

# 2) 不管有没有 sha256，都先验一遍压缩流，坏包绝不落到目标目录
if ! gzip -t "$ARCHIVE" 2>/dev/null; then
  echo "[restore] 备份包已损坏（gzip 校验失败）：$ARCHIVE" >&2
  exit 1
fi

# 3) 先解到临时目录，成功后才改名，避免中断留下半截目录
TMP="$TARGET.part-$$"
trap 'rm -rf "$TMP"' EXIT
rm -rf "$TMP"
mkdir -p "$TMP"
tar -xzf "$ARCHIVE" -C "$TMP"
rm -rf "$TARGET"
mv "$TMP" "$TARGET"
trap - EXIT

echo "[restore] 已解到：$TARGET"
echo "[restore] 内容："
ls -1 "$TARGET"

N_NOTES="$(ls -1 "$TARGET/notes" 2>/dev/null | wc -l | tr -d ' ')"
N_UPLOADS="$(ls -1 "$TARGET/uploads" 2>/dev/null | wc -l | tr -d ' ')"

echo
echo "[restore] 体检：笔记文件 ${N_NOTES} 个，图片 ${N_UPLOADS} 个"
echo "          有 secret.key：$([ -f "$TARGET/secret.key" ] && echo 是 || echo 否)"
echo "          有 users.json：$([ -f "$TARGET/users.json" ] && echo 是 || echo 否)"
echo
cat <<'TIP'
演练到此为止：笔记文件数和你印象里的数量对得上、users.json 在，就算通过。

真恢复（五步，别跳）：
  1) docker compose stop suishouji
  2) mv data data.old-$(date +%Y%m%d-%H%M%S)     # 原目录留底，不删
  3) bash scripts/restore.sh 备份包.tar.gz ./data
  4) docker compose start suishouji
  5) 打开页面登录，翻几篇老笔记 + 看一张图片，确认能读

⚠️ secret.key 必须一起恢复，否则所有设备都要重新登录。
⚠️ 数据目录属主必须是容器能读写的用户（NAS 上一般保持原来的 uid/gid）。
TIP
