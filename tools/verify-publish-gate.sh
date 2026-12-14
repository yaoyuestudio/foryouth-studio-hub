#!/bin/bash
# 发布前门禁（v1.1）
#
#   ① 红线词扫描（全仓，排除 .git；必须 0 命中）
#   ② bash tools/build.sh
#   ③ 假测试库 collect.py（必须 exit 0 且 inquiry.ok=true / total>0）
#   ④ ./verify/check.sh
#
# 任一失败 → exit 1；全过 → exit 0。
# 测试库凭据只从环境变量传入，脚本不含任何 token / 表 ID / 本机路径：
#   PSH_BASE_TOKEN + PSH_TABLE_ORDERS + PSH_TABLE_CUSTOMERS（其余 PSH_TABLE_* 可选）
#   verify/check.sh 另需一份本机快照（~/.cache/photo-studio-hub/snapshot.json）。
#
# 用法：bash tools/verify-publish-gate.sh
set -uo pipefail

HUB="$(cd "$(dirname "$0")/.." && pwd)"
cd "$HUB" || exit 1
FAIL=0
TMP=""

cleanup() {
  if [ -n "$TMP" ] && [ -d "$TMP" ]; then
    if command -v trash >/dev/null 2>&1; then
      trash "$TMP" >/dev/null 2>&1 || true
    else
      echo "  （临时目录保留：$TMP）"
    fi
  fi
}
trap cleanup EXIT

echo "══ ① 红线词扫描（全仓，排除 .git；必须 0 命中）══"
# 红线词在运行时拼装（\x 字节转义 + 正则字符类），脚本自身不会命中；
# 扫描不排除本脚本，规则不给自己开后门。
P_CI=$'\xe9\x87\x87\xe9\x9b\x86'                                  # 采+集
P_QI=$'\xe5\x99\xa8'                                              # 器
P_QS=$'\xe9\x9d\x92\xe6\x97\xb6'                                  # 青+时
P_XY=$'\xe5\xb0\x8f\xe9\x82\x80'                                  # 小+邀
P_JZ=$'\xe5\xae\xa2\xe8\xb5\x84\xe5\x9f\xba\xe5\x87\x86\xe5\xba\x93'  # 客资+基准+库
P_BY=$'\xe9\x97\xad\xe6\xba\x90\xe6\xa0\xb8\xe5\xbf\x83'          # 闭源+核心
P_ZD=$'\xe8\x87\xaa\xe5\x8a\xa8\xe6\x8a\x93'                      # 自动+抓
PAT="${P_CI}${P_QI}|${P_CI}|${P_QS}|${P_XY}|${P_JZ}|${P_BY}|${P_ZD}"
PAT="${PAT}|contact[.]db|leads[.]db|read_leads[_]db|b_partner[_]remarks"
PAT="${PAT}|decrypted[/]message|wxid[_]|PSH_LEADS[_]DB|PSH_CONTACT[_]DB|leads[-]only"
PAT="${PAT}|SuI[R]buzs|/Users/[A-Za-z0-9._-]+/"

MATCHES=$(grep -rIhoE --exclude-dir=.git --exclude-dir=__pycache__ --exclude-dir=node_modules "$PAT" . 2>/dev/null | wc -l | tr -d ' ')
if [ "$MATCHES" != "0" ]; then
  echo "✗ 红线词命中 ${MATCHES} 处（禁止发布）："
  grep -rInoE --exclude-dir=.git --exclude-dir=__pycache__ --exclude-dir=node_modules "$PAT" . 2>/dev/null | head -40
  echo "✗ 发布门禁失败：红线词未清零"
  exit 1
fi
echo "✓ 红线词 0 命中"

echo
echo "══ ② 构建（bash tools/build.sh）══"
if bash tools/build.sh; then
  echo "✓ 构建 exit 0"
else
  echo "✗ 构建失败"
  FAIL=1
fi

echo
echo "══ ③ 假测试库拉取（collect.py）══"
if [ -z "${PSH_BASE_TOKEN:-}" ] || [ -z "${PSH_TABLE_ORDERS:-}" ] || [ -z "${PSH_TABLE_CUSTOMERS:-}" ]; then
  echo "✗ 缺测试 Base 环境变量（PSH_BASE_TOKEN / PSH_TABLE_ORDERS / PSH_TABLE_CUSTOMERS）"
  echo "  本脚本不内置任何 token / 表 ID；请用测试库 env 运行，例如："
  echo "  PSH_BASE_TOKEN=... PSH_TABLE_ORDERS=tbl... PSH_TABLE_CUSTOMERS=tbl... bash tools/verify-publish-gate.sh"
  FAIL=1
else
  TMP="$(mktemp -d "${TMPDIR:-/tmp}/psh-gate.XXXXXX")"
  if PSH_CACHE_DIR="$TMP/cache" python3 collect.py --out "$TMP/snapshot.json" --quiet; then
    if python3 - "$TMP/snapshot.json" <<'PY'
import json, sys
s = json.load(open(sys.argv[1], encoding="utf-8"))
inq = s.get("inquiry") or {}
if inq.get("ok") is not True:
    raise SystemExit("inquiry.ok != true: %s" % (inq.get("reason") or "未知原因"))
if not inq.get("total"):
    raise SystemExit("inquiry.total == 0：客资表为空")
st = (inq.get("reminder") or {}).get("stats") or {}
print("  inquiry.ok=true · total=%s · byType=%s · 提醒 B=%s / C=%s · 来源=%s" % (
    inq.get("total"), inq.get("byType"), st.get("b"), st.get("c"), inq.get("source")))
PY
    then
      echo "✓ 假测试库 collect.py exit 0"
    else
      echo "✗ 假测试库 collect.py 结果不符合预期（需 inquiry.ok=true 且 total>0）"
      FAIL=1
    fi
  else
    echo "✗ 假测试库 collect.py 失败"
    FAIL=1
  fi
fi

echo
echo "══ ④ 数值验收（./verify/check.sh）══"
if ./verify/check.sh; then
  echo "✓ verify/check.sh exit 0"
else
  echo "✗ verify/check.sh 失败"
  FAIL=1
fi

echo
if [ "$FAIL" -eq 0 ]; then
  echo "✓ 发布门禁通过：红线 0 · 构建 · 假测试库拉取 · 数值验收"
  exit 0
fi
echo "✗ 发布门禁失败：禁止发布"
exit 1
