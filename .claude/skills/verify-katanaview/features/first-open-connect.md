# 首次打开与连接

用户打开应用先到开屏页，进工作台后看到默认工作区；没有行情时四个格子都是空态，连上一个数据源、选了品种才有东西看。

状态：2026-11-21，main `d7de3946`，`$B` 实跑过（空数据、只开模拟行情）。

## Sub-features

- `gate-enter` 开屏页显示本机服务状态，点「进入工作台」或按 Enter 进工作区。
- `first-screen` 默认工作区四格：图表、自选、品种详情、市场深度（同格叠着仓位 / 订单 / 账户）。
- `conn-status` 顶栏右边的连接状态钮，点开看每个连接的状态。
- `conn-add` 连接管理里「添加」→ 选一种数据源。

## How to get to it (user POV)

- 打开 `http://127.0.0.1:5174/` → 「进入工作台」。
- 顶栏「N 个连接」→「管理连接…」→「添加」。
- 主菜单（左上 `K/`，「打开菜单」）→「连接」。
- 面板空态里的「连接交易账户」（账户、市场深度面板）。

## Driving it with gstack /browse

前置：`kv_up` 已就绪，`$B console --clear; $B network --clear` 已清。

- **进工作台。** `kv_open`（内部：`$B goto`、`kv_lang`、`kv_click button "进入工作台"`）。`$B url` 以 `#/w/tab-1` 结尾。`kv_shot j1-01-first-screen`：四格都是空态，图表中间「选择一个品种开始看图」。
- **连接状态。** `kv_click button "个连接"`。出现一个浮层，每个连接一行（只开模拟行情时，默认的币安一行写「币安 公开行情：不可用，打开设置」）和「管理连接…」。`kv_shot j1-02-conn-popover`。
- **加模拟行情。** `kv_click button "管理连接"`，`kv_click button "添加" "[role=dialog]"`，`kv_click button "模拟行情" "[role=dialog]"`。对话框里多出一张「模拟行情 · 模拟」卡，行情一栏写「已连接」，对话框上方一行「已连上 模拟行情」。`kv_shot j1-04-sim-added`。
- **回工作台。** `$B press Escape` 两次。顶栏的连接数加一。
- **收账。** `kv_health j1-first-open`。

## Gotchas

- 界面语言跟 `navigator.languages` 走；无头浏览器是 `en-US`，按钮叫「Enter workspace」。`kv_open` 会切，整页重载后要再 `kv_lang`。
- 开屏页头几秒 `$B snapshot -i` 是空的（锦鲤池在加载），`kv_open` 等了 4 秒；还是空就再等再读。
- 没有可用连接时（只开模拟行情、币安被关掉），图表空态中间有「连接行情，开始看图」和一键钮「连接模拟行情」与「全部连接…」（`j01-first-open.spec.ts` 第 1、2 步走的就是它）；这是另一个入口，加完一次连接之后就没有了，要单独走一遍（`kv_click button "连接模拟行情"`，未在本次实跑，仅在截图里看到）。
- 只开模拟行情时，默认带的币安连接是红灯「不可用」，加了模拟行情之后顶栏显示「2 个连接 · 1 个出错」，是 `kv_up` 关掉币安造成的，不是被验证的改动出了错。要外网公开行情设 `KV_LIVE=1`。
- 模拟行情只在开发服务器里有，正式构建里没有。
