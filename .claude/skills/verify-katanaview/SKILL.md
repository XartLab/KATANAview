---
name: verify-katanaview
description: "在真实浏览器里启动并驱动 KATANAview 工作台，照功能地图从用户视角走一遍并留证据。改了看得见的功能要验证、要复现界面问题、或要从用户角度盘点哪里该减该修时用。"
---

# 验证 KATANAview 工作台

照 pstack 的 `create-verification-skill`（Lauren Tan，MIT；Agentskills `external/pstack`）为本仓库写的：怎么起、怎么驱动、看什么算数、怎么收尾。
功能地图在 [features/](features/README.md)：先读索引，再读要走的那个功能。地图只写用户看到的路径和能观察的结果，不写实现。

表面：浏览器里的工作台（`#/w/…`）。桌面壳、扩展包、图表包的像素断言不在这份技能里（后者见 `packages/chart/docs/contributing/testing.md`）。
六个原语（Launch、Doctor、Drive、Evidence、Cleanup、Feature map）都是仓库里的命令 `pnpm verify <子命令>`（#2200，`scripts/verify/`），不再手敲。验收用 Playwright 旅程（可重放，`e2e/journeys/*.journey.ts`），探索式走查用仓库自带的 agent-browser（开发依赖）；两者不混：走查发现的问题，写成旅程再当验收。

## 命令

```bash
pnpm verify doctor [--fix]         # 环境对不对：只读，10 秒内；红了写怎么修
pnpm verify launch [--lane [--at <ISO>]]  # 起环境；--lane = 测试车道；--at 把车道时钟拨到那一刻
pnpm verify drive <旅程> [--headed]  # 在车道上跑一条旅程，出证据包
pnpm verify evidence <包|旅程> [--pr N] [--dry-run|--push]  # 看证据包、拼 PR 评论（默认只打印）
pnpm verify cleanup [--keep|--all] # 收尾
pnpm verify map [--unverified]     # 功能地图 × 对齐表：哪些「有」的行真的验证过
```

## Doctor

新 worktree、出现意外、开工前先跑：`pnpm verify doctor`。查 Node 与 pnpm、依赖（含 KatanaUI 的提交号）、Playwright 要的浏览器版本与能不能起、agent-browser、端口、界面语言、`/tmp` 里上次留下的状态。
Playwright 要的浏览器版本与机器上装的对不上（这台机器：要 1194、装的 1243）时，`pnpm verify doctor --fix` 只建软链，不下载、不改系统别的东西。

## Launch

- `pnpm verify launch --lane`：本机服务的测试车道加整个应用的打包产物预览（冷打约半分钟）。时间固定、数据固定，**换前换后比数、跑旅程都用它**。
- `pnpm verify launch`：开发入口（`dev:all`），模拟行情会动，只用来探索；数据目录在 `/tmp/katana-verify-<端口>/`，不碰别的线程共用的 `/tmp/katana-dev-data`。

两种都在后台起，打印就绪信号与地址就返回，进程与端口记在状态文件里；超时会说卡在哪并贴日志末尾。已经起着一套就拒绝再起。

`launch --lane` 打印的整个应用地址（例 `http://127.0.0.1:5332/`）**普通浏览器直接打开就连得上车道服务**：预览服务器的找服务插件读的是车道服务写的交接文件，页面向同源的 `/__katana/service` 要地址与 token，跟 `dev:all` 同一条路，不靠 Playwright 注入，正式构建里没有。
所以 agent-browser 不用 eval、不用注入：`ab_open <地址>` → 「进入工作台」→ 首屏图表格子里的「连接模拟行情」→ 点一下就有数据；「新建」→「从模板新建」→「综合看盘」等 A 股看板也有数。
注意：这条路用的是服务的默认模拟行情，不加 `--at` 时间是真实时钟（不是旅程里固定的交易日），非交易日部分格子会写「不是交易日」；要固定时间比数用 `drive` 的旅程。

`--at <ISO 时间>`（只配 `--lane`；写成 `--at=<ISO>` 也行）：起好后新建一条时钟固定在那一刻的车道，并把它的 token 写进交接文件，普通浏览器按同一条路拿到这条车道，服务与页面看到的行情、交易日判断都按那一刻；不给就是现在的真实时钟（浏览器自己的 `Date.now` 不被拨动）。**A 股走查要在交易日跑**，默认用 `pnpm verify launch --lane --at 2026-09-30T15:30:00+08:00`，综合看盘每格才有数、不出现「不是交易日」。已开着的页面要刷新才换车道。

agent-browser 走查开发入口或车道（地址以 launch 打印的为准）：

```bash
. .claude/skills/verify-katanaview/scripts/ab-env.sh
ab_open http://127.0.0.1:5173/     # 开屏页，中文界面，1600×900
```

本机服务的数据（连接、模拟盘账户、台账）不随浏览器会话清空；车道（`--lane`）每条旅程自带新车道，不受影响。

## Drive

- **验收**：`pnpm verify drive <旅程>`。旅程在 `e2e/journeys/<名字>.journey.ts`（verify 专用），或冒烟集里的 `jNN-*.spec.ts`（`drive j01`）；每步是「动作 → 断言用户看到的」，断言写 `expect(定位, '中文说明')`，说明成为证据包里这条断言的名字。写法见 `e2e/journeys/verify-kit.ts` 与 `ashare-board.journey.ts`。
- **探索**：agent-browser。按角色和名字找：`$AB find role button click --name "个连接"`（名字是子串匹配）；找不到时 `$AB snapshot -i -c` 看这一屏有哪些控件和名字。
- 没有可用名字的控件（例：图上的快捷买卖钮只有 title）：先 `$AB eval` 给它挂 `data-v…` 再 `$AB click "[data-v…]"`，并把「缺名字」记成一条发现。
- 打字用 `$AB keyboard type "…"`、`$AB press Enter`（真实按键）；键盘路径和鼠标路径要分开走，结果可能不一样（见 [选品种](features/pick-symbol.md) 的 Gotchas）。
- 每一步之后 `ab_facts` 记一次用户眼前有什么；等界面用 `$AB wait <毫秒>` 或再读一次，不凭上一步的输出推断。
- 一分钟规矩：整条旅程超过 60 秒，manifest 里 `overBudget: true`，算 bug。

## Evidence

每次 drive 写一个证据包 `.verify/<短提交>-<旅程>/`（仓库根，已在 `.gitignore`；`KATANA_VERIFY_OUT` 可换位置）：`manifest.json`（提交、旅程、每步的名字与过没过与用时、每步的断言、看到的数 facts、待办 todo、页面异常与控制台与 4xx/5xx、总用时、overBudget）、每步一张截图、`terminal.txt`。同名的包每次重跑覆盖。
`pnpm verify evidence <旅程> --pr <号>` 默认只在本地打印将要推到 `.github/pr-assets/<号>/<包名>/` 的路径与评论正文；`--push` 才真推并贴评论（用法见 `docs/contributing/testing.md`）。
走不到的路径照实写：试了哪条命令、缺什么前置条件。不拿另一条入口顶替。agent-browser 的走查截图存 `$VERIFY_OUT/<旅程>-<序号>-<名字>.png`（`ab-env.sh` 设的目录，默认还在草稿目录，与证据包分开），只是走查记录。

## Cleanup

- `pnpm verify cleanup`：关自己起的进程（连子孙）、只删这次 launch 自己建的临时目录（状态文件里记着）与状态，别的线程留下的不碰。`--keep` 只关进程；`--all` 另清 `/tmp` 里共用的本机服务状态，别的线程的服务还在跑就拒绝。
- `$AB close`。别手动 kill 别人起的东西。
- 这次下过的模拟单：反向市价单平掉，再到「订单」「仓位」标签确认没有持仓。模拟盘账户、加过的连接留着（下次还用），在报告里写明留了什么。
- 证据包不删。

## Feature map

`features/` 每条文首有 frontmatter（`id`、`entry`、`journey`、`parity`），`pnpm verify map` 列出：功能地图几条、各自有没有可跑的旅程；对齐表里状态「有」的行，挂在有旅程的功能上的几条，其余标「未验证」。
`parity` 只挂旅程真的断言了的行。回答「某某做完整没有」，先看这个数，再看没挂的行。

## 报告怎么写

每条旅程一段：用户想做什么 → 走了几步、每步看到什么 → 卡在哪 / 多余的是什么 → 建议（先减后加，照 `subtract-before-you-add`、`experience-first`）。数字都来自 `ab_facts` / `ab_count` 的输出，没走完的标「未走完」。
