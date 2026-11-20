---
id: first-open-connect
entry: 开屏页「进入工作台」→ 图表格子里的「连接模拟行情」
journey: e2e/journeys/j01-first-open.spec.ts
parity: []
---
# 首次打开与连接

用户打开应用先到开屏页，进工作台后看到默认工作区；没有行情时四个格子都是空态，连上一个数据源、选了品种才有东西看。

## Sub-features

- `gate-enter` 开屏页显示本机服务状态，点「进入工作台」或按 Enter 进工作区。
- `first-screen` 默认工作区四格：图表、自选、品种详情、市场深度（同格叠着仓位 / 订单 / 账户）。
- `conn-status` 顶栏右边的连接状态钮，点开看每个连接的状态。
- `conn-add` 连接管理里「添加」→ 选一种数据源。

## How to get to it (user POV)

- 打开 `http://localhost:5173/` → 「进入工作台」。
- 顶栏「N 个连接」→「管理连接…」→「添加」。
- 主菜单（左上 `K/`）→「连接」。
- 面板空态里的「连接交易账户」（账户、市场深度面板）。

## Driving it with agent-browser

前置：Launch 完成，`ab_open` 之后在开屏页。

- **进工作台。** `$AB find role button click --name "进入工作台"`。`$AB get url` 以 `#/w/` 结尾的地址；`ab_facts` 里有四个 panes。
- **看第一屏。** `ab_facts`。2026-11-19 的基线：`buttonsOnScreen` 103，四格 `empty` 全是 true，每格 `header` 40，市场深度那格 `bottomTabs` 24。
- **连接状态。** `$AB find role button click --name "个连接"`。出现一个对话框，里面每个连接一行（「币安 公开行情：出错，打开设置」这样的名字）和「管理连接…」。
- **加模拟行情。** `$AB find role button click --name "管理连接"`，`$AB find role button click --name "添加"`，`$AB find text "模拟行情" click`。连接管理里多出一张「模拟行情 · 模拟」卡，行情一栏写「已连接」。
- **回工作台。** `$AB press Escape` 两次。顶栏的连接数加一。
- **证据。** `$AB screenshot ./$VERIFY_OUT/j1-01-first.png`、`j1-02-conn.png`。

## Gotchas

- 界面语言跟浏览器语言走；没设中文环境变量时按钮叫「Enter workspace」，上面的命令全找不到。
- 开屏页头几秒 `snapshot -i` 是空的（锦鲤池在加载），等到出现「进入工作台」再点。
- 「模拟行情」只在开发服务器里有，正式构建里没有；连接存在本机服务里，上次加过这次还在，`conn-add` 那一步会多出第二张同名卡。
- 默认带一个「币安 公开行情」连接；在币安不让访问的网络里它一直是「出错」，顶栏的红点和「1 个出错」会一直亮着，不代表这次走查出了错。
- 测试车道（e2e 的 `lanes`）下空态里会有「连接模拟行情」钮；`pnpm dev:all` 的默认状态下没有，要走连接管理。
