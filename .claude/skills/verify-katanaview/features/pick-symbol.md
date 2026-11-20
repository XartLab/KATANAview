---
id: pick-symbol
entry: 图表头部品种钮、空态里的「选择品种」、自选里点一行
journey: e2e/journeys/j02-watchlist-chart.spec.ts
parity: []
---
# 选品种

用户给一张图（或别的看品种的面板）选品种；同一个联动组里的面板一起换。第一次选是大的「品种搜索」对话框，选过以后点头部的品种钮是小的「快速换品种」浮层。

## Sub-features

- `symbol-search` 品种搜索对话框：搜索框、分类页签、左栏筛选、结果行。
- `symbol-quick` 快速换品种浮层：最近、标签筛选、结果行。
- `symbol-type` 焦点在图上时直接打字就开始搜。
- `symbol-link` 联动组里别的面板（品种详情、市场深度）跟着换。

## How to get to it (user POV)

- 图表头部最左的品种钮（没选时叫「选择品种」，选了以后是品种代码）。
- 图表、品种详情、市场深度空态里的「选择品种」钮；市场深度头部的品种钮。
- 焦点在图上时直接打字。
- 自选面板里点一行。

## Driving it with agent-browser

前置：在工作台里，「模拟行情」已连接。

- **打开搜索。** 没选过品种时 `$AB find role button click --name "选择品种"`。出现「品种搜索」对话框（2026-11-19：1120×733，44 个按钮，焦点在「搜索品种」输入框）。
- **用鼠标选。** `$AB find text "SIM1 · 加密货币" click`。对话框关掉；第一格的名字变成 `SIM1USDT.P（窗格 1）`，品种详情、市场深度的名字也带上 `SIM1USDT.P`。
- **用键盘选。** 打开后 `$AB keyboard type "SIM1"`，等结果只剩一行，`$AB press Enter`。图换成了 SIM1。**再读一次对话框**：`ab_facts` 的 `dialogs` 应该是空的（现状见 Gotchas）。
- **快速换。** 选过以后 `$AB find role button click --name "品种："`，`$AB find text "SIM2" click`。浮层关掉，图换成 SIM2。
- **联动。** `ab_facts` 里三格的名字都带同一个代码；`ab_count SIM1USDT` 数一下屏幕上这个代码出现几处（2026-11-19：9 处；快速换品种浮层开着时 11 处）。
- **证据。** `$AB screenshot ./$VERIFY_OUT/j2-02-data.png`。

## Gotchas

- **键盘选完以后「快速换品种」浮层开着**（2026-11-19 在 main `e63bf8c` 上两次复现，真实按键）：Enter 选中品种后，头部品种钮上弹出快速换品种，要再按一次 Esc。鼠标点结果行没有这个问题。走键盘路径时这一步会红，是产品的问题，不是脚本的问题。
- 搜 `SIM3` 按 Enter 选到的是现货 `SIM3USDT`，不是永续；要永续得看清结果行再选。
- 屏幕上叫「选择品种 / 添加品种」的钮在第一屏有 7 个，`find role button --name "选择品种"` 点的是第一个（图表头部那个）。
- 「币安：品种目录没取到」的黄字在搜索对话框和快速浮层里都会出现（币安连接出错时），不影响模拟品种。
