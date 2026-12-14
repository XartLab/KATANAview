---
name: verify-katanaview
description: "在真实浏览器里验证 KATANAview 工作台：功能旅程（drive）、像用户一样做任务（walk）、量样子（look）、汇报告（report）。改了看得见的功能要验证、要复现界面问题、要从用户角度盘点哪里卡、哪里丑、哪里该减时用。"
---

# 验证 KATANAview 工作台

照 pstack 的 `create-verification-skill`（Lauren Tan，MIT；Agentskills `external/pstack`）为本仓库写的，第二版（#2207，设计在 #2206）：一页说完——四层、何时用哪层、谁来做、命令。
表面是浏览器里的工作台（`#/w/…`）；桌面壳、扩展包、图表包的像素断言不在这里。命令都是仓库里的 `pnpm verify <子命令>`（`scripts/verify/`），证据都进 `.verify/`（已在 `.gitignore`），截图里没有账号。

## 四层，各答一个问题

| 层 | 回答 | 命令 | 何时用 |
| --- | --- | --- | --- |
| 1 功能旅程 | 功能在不在、数对不对 | `drive <旅程>` | 改了功能；旅程写在 `e2e/journeys/`，验收用它，可重放 |
| 2 任务走查 | 用户能不能完成他要做的事、卡在哪 | `walk <任务卡> …` | 想知道好不好用：新功能、改了布局、盘点卡点 |
| 3 样子评审 | 看起来对不对、像不像专业工具 | `look <看板>`，再由评审打分 | 样式不满意、改了样式、对参照 |
| 4 视觉回归 | 定下来的样子有没有被改坏 | pixelgate（试点 #2130） | 用户点过头的画面 |

走查与量尺发现的问题，写成旅程再当验收；两者不混。探索式点一点也可以用仓库自带的 agent-browser（见下），但**不当证据**。

## 角色

- **当用户**：Sonnet（high）。只用 `pnpm verify walk`，不读仓库代码与文档，不看任务卡的 `success`；第一次进来就像新用户。规矩与记录格式见 [rubric/walk.md](rubric/walk.md)。
- **评审**：Opus（medium），**不是写这块代码的那个**。读 `look` 的指标与截图、本机参照图（复盘吧、TradingView、OpenBB，放 `.verify/refs/<看板>/`，不上传），照 [rubric/look.md](rubric/look.md) 打分，出前十条改动建议。
- **主会话**：选任务卡与看板、派人、审结论（抽查走查截图与评审的证据）、把建议拆成按模块的票。结论只当建议，改不改由用户定。

## 命令速查

```bash
pnpm verify doctor [--fix]                 # 环境对不对，10 秒内；--fix 只建 Playwright 浏览器软链
pnpm verify launch [--lane [--at <ISO>]]    # 起环境：--lane 测试车道，--at 把车道时钟拨到那一刻（给人手动看）；不带 --lane 是 dev:all（模拟行情会动，只探索）
pnpm verify drive <旅程> [--headed]         # 层 1：跑旅程，出证据包
pnpm verify walk <卡> start [--fresh]       # 层 2：开始（--fresh 从开屏页起，像新用户）；之后：
pnpm verify walk <卡> click <x> <y> | type <文字> | press <键> | scroll <方向> [量] | wait <毫秒> | shot
pnpm verify walk <卡> note <想法>           # 出声想，记在下一个动作上
pnpm verify walk <卡> done 成功|失败 <原因>  # 结束；然后 sus <十个 1–5 的分>
pnpm verify look <看板> [--at 时刻]         # 层 3：量指标，<60 秒
pnpm verify report [包…]                   # 汇成 Markdown 与一页 HTML，<10 秒
pnpm verify evidence <包|旅程> [--pr N]     # 拼 PR 评论（默认只打印，--push 才推）
pnpm verify map [--unverified]             # 功能地图 × 对齐表：哪些「有」的行真的验证过
pnpm verify cleanup [--keep|--all]         # 收尾：关自己起的进程（含走查的后台浏览器）、只删自己建的目录
```

## 走查（层 2）

- 任务卡在 [tasks/](tasks/README.md)：`goal` 是用户的话，`success` 是评审核对用的判据，`budget` 是步数 / 分钟，`at` 是车道固定的时刻（默认 2026-09-30 15:30 北京时间，交易日刚收盘），`board` 是起点放哪份内置看板。现有 8 张，覆盖复盘吧的日常。
- **受限驱动**：能做的只有上面这些动作，没有选择器、eval、DOM 读取，不存在的动作被拒绝。每个动作自动截图、追加进 manifest（序号、动作、坐标、想法、耗时、截图）；超步数或分钟自动判失败。
  会话在后台进程里，跨多次 Bash 调用接着走，不用自己写 shell 包装。每张卡一个干净会话。
- 走查者读截图用图片查看工具（Read），点的是屏幕坐标（1600×900）。

## 量样子（层 3）

`look` 在车道上开那份内置看板模板（id 见 `src/analysis/board.ts` 的 `builtIn`，例：`cn-live` 综合看盘、`cn-theme-moves` 题材异动、`cn-limit-up-review` 涨停复盘、`cn-after` 盘后复盘），量：可见数据格数、字号种数与最小字号、对比度（WCAG 公式自己算，不是 axe）、被截断的格子、空白占比、行高、数字列的对齐与小数位、设计系统外的颜色（对照 `@katana-ui/tokens`）。出 `look.json`、整屏图与每格图。指标是事实不是评分；评分由评审照 rubric 打。

## 起环境与旅程

- `launch --lane` 在后台起，打印就绪就返回；已经起着一套就拒绝再起。**`walk`、`look`、`drive` 只要它起着，各自按卡里（或 `--at`）的时刻新建车道、用完删，不必先 `launch --at`**。真实时钟碰上周末时模拟数据是空的，所以卡与 look 都固定时刻（默认 2026-09-30 15:30 北京时间）。
- `launch --lane --at <ISO>` 是给**人手动看**用的：起好后新建一条时钟固定在那一刻的车道，把它的 token 写进交接文件；普通浏览器（含 agent-browser）打开打印的地址，页面向同源的 `/__katana/service` 要地址与 token，就连上这条车道，不靠注入。不给 `--at` 是真实时钟，非交易日部分格子会写「不是交易日」。已开着的页面刷新才换车道。建车道的代码与 walk / look 共用（`lane-session.mjs` 的 `createLane`）。
- 旅程：`e2e/journeys/<名字>.journey.ts`（用 `verify-kit.ts` 的 `journeyStep`，一步一张截图）；一分钟规矩：超过 60 秒 manifest 标 `overBudget`，算 bug。写法看 `ashare-board.journey.ts`。
- 功能地图在 [features/](features/README.md)：先读索引再读要走的那个功能，只写用户看到的路径和能观察的结果；`parity` 只挂旅程真的断言了的行。

## 探索（不当证据）

```bash
. .claude/skills/verify-katanaview/scripts/ab-env.sh
ab_open http://127.0.0.1:5173/     # 开发入口，或 launch --lane 打印的地址（连得上车道服务）；中文界面，1600×900
$AB find role button click --name "个连接"; $AB snapshot -i -c; $AB keyboard type "…"; $AB press Enter
```

没有可用名字的控件（例：图上的快捷买卖钮只有 title）记成一条「缺名字」的发现。键盘路径与鼠标路径分开走。

## 收尾与报告

- `cleanup`：关自己起的进程、删自己建的目录；`--all` 另清共用状态，别的线程的服务还在跑就拒绝。别手动 kill 别人起的东西。证据包不删。
- 下过模拟单的探索：反向市价单平掉，在「订单」「仓位」标签确认没有持仓；模拟盘账户、加过的连接留着，在报告里写明。
- 报告：每条旅程 / 每张卡一段：目标 → 步骤与看到什么 → 卡在哪、多余的是什么 → 建议（先减后加，照 `subtract-before-you-add`、`experience-first`）。数字来自命令的输出，没走完的标「未走完」。走不到的路径照实写试了什么、缺什么，不拿另一条入口顶替。
