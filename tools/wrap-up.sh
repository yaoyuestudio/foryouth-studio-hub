#!/bin/bash
# 开源版收尾自检：产物齐全 + 没有本机私有痕迹
#
# 用法：
#   bash tools/wrap-up.sh
#
# 检查项：
#   ① 四件产物存在且非空
#   ② 全目录（除 .git）无 /Users/<本机路径> 绝对路径
#   ③ 全目录无真实飞书 Base token（本仓通用占位串，仅为保险）
#   ④ 全目录无私人目录名（个人工作区名不进开源仓）
# 退出码：0 全过 / 1 有硬项失败
set -uo pipefail

HUB="$(cd "$(dirname "$0")/.." && pwd)"
cd "$HUB" || exit 1
FAIL=0

echo "══ ① 构建产物 ══"
for f in deck.html console.html wechat.html client.js; do
  if [ -s "$f" ]; then
    echo "  ✓ ${f}（$(wc -c < "$f" | tr -d ' ') 字节）"
  else
    echo "  ✗ 缺产物或空文件：$f（先跑 bash tools/build.sh）"
    FAIL=1
  fi
done

scan() {
  local label="$1" pattern="$2"
  echo
  echo "══ $label ══"
  local hits
  hits=$(grep -rn --exclude-dir=.git --exclude-dir=__pycache__ -E "$pattern" . 2>/dev/null | head -5)
  if [ -n "$hits" ]; then
    echo "$hits"
    echo "  ✗ 发现残留命中"
    FAIL=1
  else
    echo "  ✓ 0 命中"
  fi
}

# 注意：这里只放「形状」正则，不把任何真实 token / 目录名写进脚本，否则脚本本身就成了残留。
scan "② 本机绝对路径" "/Users/[A-Za-z0-9._-]+/"
scan "③ 写死的 Base token（20+ 位字母数字字面量）" "--base-token[= ][\"']?[A-Za-z0-9]{20,}"
scan "④ 写死的飞书表 ID（tbl + 16 位左右的独立词）" "(^|[^A-Za-z0-9])tbl[A-Za-z0-9]{12,24}([^A-Za-z0-9]|$)"
scan "⑤ 私人目录名" "untit(i|l)ed (photo-Agent|pipeline|ok)"

echo
if [ "$FAIL" -eq 0 ]; then
  echo "✓ wrap-up 完成（硬项全过）"
else
  echo "✗ wrap-up 有硬项失败"
fi
exit "$FAIL"
