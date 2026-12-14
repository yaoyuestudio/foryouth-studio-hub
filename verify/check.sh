#!/bin/bash
# 一键数值验收：起本地 mock 服务 → 和基线逐项比 → 退出码即门禁（0 过 / 1 红）
#
#   ./verify/check.sh                 # 用默认端口 18801
#   PORT=18999 ./verify/check.sh      # 换端口
#   ./verify/check.sh --json /tmp/x.json --shot /tmp/x.png
#
# 改版后确认新数值是有意的，再跑：node verify/run.mjs --rules ... --update
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2

# ---- R3 基线指纹（T-H，2026-12-10）----
# rules/baselines 是契约，不是可随手改的实现。指纹不一致说明契约变过：
# 先 `git diff verify/` 复核新数值确实是有意的，再 `node verify/fingerprint.mjs --update` 并与代码同一次 commit。
if ! node verify/fingerprint.mjs; then
  echo "✗ 门禁拒绝运行：基线指纹不一致（见上）。还原改动，或复核后更新指纹再 commit。"
  exit 1
fi

PORT="${PORT:-18801}"
SERVE_LOG=/tmp/verify-hub-serve.log
node verify/serve-hub.mjs --port "$PORT" > "$SERVE_LOG" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null' EXIT

for _ in $(seq 1 40); do
  if curl -sf -o /dev/null "http://127.0.0.1:$PORT/console.html"; then break; fi
  sleep 0.2
done

FAIL=0
for R in verify/rules/*.json; do
  N=$(basename "$R" .json)
  node verify/run.mjs \
    --rules "$R" \
    --base "http://127.0.0.1:$PORT" \
    --shot "/tmp/verify-$N.png" \
    --json "/tmp/verify-$N.json" \
    "$@" || FAIL=1
done

# Qoder 深空舱：模式入口 / 真实数据逐字段 / 左下角四按钮 / 外壳自测 71/71
echo "— Qoder 深空舱"
node verify/qoder-smoke.mjs --base "http://127.0.0.1:$PORT" --shot /tmp/verify-hub-qoder.png --json /tmp/verify-hub-qoder.json || FAIL=1

# 覆盖层联调（P1-1）：自起 18803 + 临时 overrides 目录，不碰 ~/.config
OVERRIDES_SMOKE_PORT=$((PORT + 2)) node verify/overrides-smoke.mjs || FAIL=1

exit $FAIL
