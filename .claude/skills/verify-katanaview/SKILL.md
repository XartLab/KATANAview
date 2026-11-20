---
name: verify-katanaview
description: "在真实浏览器里启动并驱动 KATANAview 工作台，照功能地图从用户视角走一遍并留证据。改了看得见的功能要验证、要复现界面问题、或要从用户角度盘点哪里该减该修时用。"
---

# 验证 KATANAview 工作台

照 pstack 的 `create-verification-skill`（Lauren Tan，MIT；Agentskills `external/pstack`）为本仓库写的：怎么起、怎么驱动、看什么算数、怎么收尾。
功能地图在 [features/](features/README.md)：先读索引，再读要走的那个功能。地图只写用户看到的路径和能观察的结果，不写实现。

表面：浏览器里的工作台（`#/w/…`）。桌面壳、扩展包、图表包的像素断言不在这份技能里（后者见 `packages/chart/docs/contributing/testing.md`）。
驱动工具：仓库自带的 agent-browser（开发依赖，`docs/contributing/testing.md`「在浏览器里验」）。交付用的证据包仍然用 design-pipeline 的 `evidence capture`，这里的截图只是走查记录。

## Launch

```bash
pnpm install                                  # 新 worktree 才要
pnpm dev:all > .scratchpad/dev.log 2>&1 &     # 界面 http://localhost:5173，本机服务一起起
. .claude/skills/verify-katanaview/scripts/ab-env.sh
ab_open                                       # 开屏页，中文界面，1600×900
```

就绪信号：`.scratchpad/dev.log` 里出现 `[service] 地址与 token 写在 …`，并且 `$AB snapshot -i` 里有按钮「进入工作台 Enter」（开屏页的锦鲤池要几秒，之前是 `(no interactive elements)`）。

本机服务的数据（连接、模拟盘账户、台账）存在 `/tmp/katana-dev-data` 与 `/tmp/katana-console-0/`，**不随浏览器会话清空**：上一次加过的「模拟行情」连接、开过的模拟盘账户下次还在。浏览器这一侧（工作区、外观）每次 `ab_open` 都是新的。

## Doctor

出现意外先跑，只读：

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:5173/   # 200
tail -3 .scratchpad/dev.log                                        # 有 [service] 行，没有报错
$AB get url                                                        # about:blank = 会话丢了，重新 ab_open
$AB eval "navigator.languages.join()"                              # zh-CN；是 en-US 就按英文找不到中文控件
$AB errors                                                         # 页面未捕获异常
```

## Drive

- 按角色和名字找：`$AB find role button click --name "个连接"`（名字是子串匹配）；找不到时 `$AB snapshot -i -c` 看这一屏有哪些控件和名字。
- 没有可用名字的控件（例：图上的快捷买卖钮只有 title）：先 `$AB eval` 给它挂 `data-v…` 再 `$AB click "[data-v…]"`，并把「缺名字」记成一条发现。
- 打字用 `$AB keyboard type "…"`、`$AB press Enter`（真实按键）；键盘路径和鼠标路径要分开走，结果可能不一样（见 [选品种](features/pick-symbol.md) 的 Gotchas）。
- 每一步之后 `ab_facts` 记一次用户眼前有什么；等界面用 `$AB wait <毫秒>` 或再读一次，不凭上一步的输出推断。

## Evidence

- 每条旅程的截图存 `$VERIFY_OUT/<旅程>-<序号>-<名字>.png`（默认 `.scratchpad/verify/`，不进仓库）：`$AB screenshot ./$VERIFY_OUT/j1-01-first.png`，路径要以 `./` 开头。
- 记动作和结果，不只拍终屏；会改数据的动作（下单、开账户）再从第二个地方读一次（订单表、仓位表）。
- 走不到的路径照实写：试了哪条命令、缺什么前置条件。不拿另一条入口顶替。
- **报错与日志（每条旅程结束时固定做）**：`ab_logs <旅程>`（见 `scripts/ab-env.sh`）把 `$AB console`、`$AB errors`、`$AB network requests` 的输出存成 `$VERIFY_OUT/<旅程>-logs.txt`。然后逐条判，写进报告的「报错与日志」一节：
  - 未捕获异常、console error：一律记发现。
  - console warning：列出，写明每次都有还是只在某一步出现；框架自己的开发期提示单独标注。
  - 失败的请求（4xx/5xx、断连）：看用户那一刻看到什么，是空态说明、还是静默空白、还是原始错误文本。
  - **报错友好度**：用户看到的报错文案是否说清「出了什么事」「该谁动（用户还是系统）」「下一步」；原始异常文本、英文堆栈、`undefined`、`[object Object]` 露给用户的算发现。
  - 要有错路：每条旅程至少走一条故意出错的路径（没连接就开图、坏输入、断开服务），不只走正路。

## Cleanup

- `$AB close`。开发服务器只停自己起的那一个。
- 这次下过的模拟单：反向市价单平掉，再到「订单」「仓位」标签确认没有持仓。模拟盘账户、加过的连接留着（下次还用），在报告里写明留了什么。
- 证据目录不删。

## 两类检查，分开记

- **固定数据**：本机服务的模拟行情（`pnpm dev:all`）与模拟盘账户，不联网、不要密钥。本技能默认只做这一类。
- **真实来源**：真实券商 / 交易所连接，只在有授权的机器上做，密钥由 Curry 放；做不了标「未验证」，不拿模拟结果顶替。
- 报告里每条旅程标明类别。产品缺陷与验证环节自己的问题（命令写错、前置缺失）分开汇报；验证任务里不顺手补产品功能。

## 报告怎么写

每条旅程一段：用户想做什么 → 走了几步、每步看到什么 → 卡在哪 / 多余的是什么 → 建议（先减后加，照 `subtract-before-you-add`、`experience-first`）。数字都来自 `ab_facts` / `ab_count` 的输出，没走完的标「未走完」。
