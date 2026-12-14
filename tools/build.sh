#!/bin/bash
# 一键重建产物（开源版）
#
# 源码 → 产物的链路：
#   build-qoder.py   qoder/shell.html → qoder.shell.html（图标 base64 内嵌）
#   build-console.py deck.template.html + deck.css + deck.js → deck.html
#                    console.template.html + console.js → console.html
#                    最后自动串 build-client.py（client.js 内嵌 console.html）
#   build-wechat.py  wechat.template.html + wechat.css + wechat.js → wechat.html
#
# 用法：
#   bash tools/build.sh              # 重建全部产物
#   bash tools/build.sh --check-only # 只检查环境与脚本是否齐（不写文件）
#
# 退出码：0 成功 / 2 用法错误 / 4 构建失败
set -uo pipefail

HUB="$(cd "$(dirname "$0")/.." && pwd)"
cd "$HUB" || exit 4

MODE="build"
case "${1:-}" in
  --check-only) MODE="check" ;;
  "")           MODE="build" ;;
  *) echo "用法: bash tools/build.sh [--check-only]" >&2; exit 2 ;;
esac

for s in build-qoder.py build-console.py build-client.py build-wechat.py; do
  if [ ! -f "$s" ]; then echo "✗ 缺构建脚本 $s" >&2; exit 4; fi
done
command -v python3 >/dev/null 2>&1 || { echo "✗ 找不到 python3（需要 Python 3.9+）" >&2; exit 4; }

if [ "$MODE" = "check" ]; then
  echo "✓ 构建环境就绪：python3 $(python3 --version 2>&1 | awk '{print $2}')，4 个构建脚本齐全"
  exit 0
fi

for s in build-console.py build-wechat.py build-client.py; do
  echo "▶ python3 $s"
  python3 "$s" || { echo "✗ 构建失败：$s" >&2; exit 4; }
done

echo "✓ 构建完成（deck.html / console.html / wechat.html / client.js）"
echo "  下一步：可选跑 ./verify/check.sh（需要 Node + Chrome + 一份快照）"
