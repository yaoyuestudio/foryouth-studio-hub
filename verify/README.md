# verify · 数值验收（不再靠截图判断界面）

> 🟢 一句话：把「按钮多大、离边几像素、字号会不会跟着字体设置变」写成可比较的数字，跑一条命令就出结论；截图只在需要给人看时留一张。

## 为什么建这个

以前每个会话验收都临时写 probe / CDP 脚本（一个会话能写 12 个），再用 `read_image` 肉眼看图。问题：

- **不可判定**：同一张图，两个人能得出两种结论。
- **不可回归**：这次看完，下次改动还得再看一遍。
- **重复造轮子**：每次都要重新起 Chrome、处理挂起、找端口。

现在：规则写进 JSON，数值和基线比，`exit 0/1` 就是门禁。

## 文件

| 文件 | 作用 |
|:--|:--|
| `lib.mjs` | CDP 驱动：起 headless Chrome（端口用 0 + DevToolsActivePort，不抢端口）、导航、执行 JS、量 rect/computedStyle、截图、清理 |
| `run.mjs` | 规则执行器：`--update` 建基线；默认模式比对基线；`--json` / `--shot` 出证据 |
| `serve-hub.mjs` | 本地 mock：静态托管仓库 + 用 `~/.cache/photo-studio-hub/snapshot.json` 模拟 `/api/photo-studio-hub` |
| `rules/*.json` | 验收规则：工作台 / 驾驶舱（iframe）/ 微信客资 |
| `baselines/*.json` | 基线数值（**要提交**，它就是契约） |
| `check.sh` | 一键：起服务 → 跑规则 → 退服务 |
| `run-issue1.sh` | issue #1 的 13 项回归（算数 / 写回 / 页面三段，假数据 + 临时目录） |
| `issue1-collect.py` | 01/02/03/07/08/09/12/13：直接调 `collect.build()` 断言口径 |
| `issue1-writeback.mjs` | 05/06：模拟宿主 + 假 feishu CLI 驱动 `index.js` 写回 |
| `issue1-console.mjs` | 01/02/03/04/06/07/09/10/11/13：无头 Chrome + 临时快照 + 独立模式刷新失败 |
| `issue1-fixtures.py` | 给页面回归生成临时快照（只写临时目录） |

## 用法

```bash
./verify/check.sh                      # 日常验收：过了 exit 0，红了 exit 1
./verify/check.sh --json /tmp/r.json   # 同时落结构化结果
bash verify/run-issue1.sh              # issue #1 的 13 项回归：过了 exit 0
node verify/run.mjs --rules verify/rules/hub-console.json --base http://127.0.0.1:18801 --update
                                       # 有意改版后重置基线（先看 diff 再提交）
```

输出示例：

```
✓ hub-console：20/20 通过

✗ hub-console：17/20 通过
  ✗ close-x.fontSize：样式不一致 {"expect":"7.5px","actual":"99px"}
```

## 规则怎么写

```json
{
  "name": "hub-console",
  "url": "/console.html?workbench=1",
  "viewport": [1440, 1000],
  "ready": "window.__PSH__ && document.querySelector('.ui-x')",
  "targets": [
    { "id": "close-x", "selector": ".ui-x", "count": false,
      "rect": ["width", "height"],
      "style": ["fontSize", "fontWeight", "width", "height"] }
  ],
  "invariants": [
    { "id": "no-h-overflow",
      "js": "document.documentElement.scrollWidth <= window.innerWidth + 1" }
  ]
}
```

- `count:false`：数量会随可见面板变，不比数量（改用 invariant 判下限）。
- `rect`：要比的位置/尺寸字段，默认 `["width","height"]`；容差默认 1px。
- `visible:true`：只量可见元素（隐藏元素 rect 是 0，别拿来做基线）。
- `invariants[].js`：返回布尔值；适合「无横向溢出」「字号不跟着字体设置变」这类逻辑规则。
- `setup`：进页面后先执行的 JS（例如模拟打开某个面板）。

## 基线纪律

1. 改完 UI，先 `./verify/check.sh` 看红在哪。
2. 确认新数值是**有意改的**，再 `--update`，并 `git diff verify/baselines/` 复核。
3. 基线文件跟代码一起提交；只改代码不改基线 = 门禁失效。

## 边界（别把它当万能）

- 支持 iframe：规则里写 `"frame": "#cdFrame"` 即可在子文档里查选择器 / 跑不变量；只覆盖尺寸与溢出，不覆盖 3D 动画流畅度。
- 数据来自本机快照，数值类结论（金额、单数）不在这里测。
- 它替代的是「用眼睛量尺寸」，不替代审美判断；整体观感仍需要人看一眼（`--shot` 就是给这一眼用的）。
