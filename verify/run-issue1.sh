#!/bin/bash
# issue #1 的 13 项回归（算数 / 写回 / 页面三段），可复跑。
#
#   bash verify/run-issue1.sh
#   PSH_ISSUE1_ROOT=<另一份仓库> bash verify/run-issue1.sh   # 负控：旧代码应红
#
# 全部使用假数据与临时目录：不连真实飞书、不写 ~/.cache/photo-studio-hub。
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
FAIL=0

echo "══ ① collect.py 算数（01/02/03/07/08/09/12/13）══"
python3 verify/issue1-collect.py || FAIL=1

echo
echo "══ ② 写回链路（05/06 · 模拟宿主 + 假 feishu CLI）══"
node verify/issue1-writeback.mjs || FAIL=1

echo
echo "══ ③ 页面 + 独立模式（01/02/03/04/06/07/09/10/11/13 · 无头 Chrome）══"
node verify/issue1-console.mjs || FAIL=1

echo
if [ "$FAIL" -eq 0 ]; then
  echo "✓ issue #1 回归全部通过"
  exit 0
fi
echo "✗ issue #1 回归有红项"
exit 1
