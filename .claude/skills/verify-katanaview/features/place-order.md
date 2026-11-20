---
id: place-order
entry: 图上快捷买卖、市场深度梯子、下单面板
journey: none
parity: []
---
# 下单

用户连上能下单的账户以后，在图上、市场深度梯子上或下单面板里下单，在仓位、订单表里看结果。没有账户时这些地方显示去连接的入口。

## Sub-features

- `acct-connect` 从面板的「连接交易账户」到连接管理。
- `acct-paper` 开一个模拟盘账户（账户名、市场、初始资金）。
- `chart-quick` 图左上角的快捷「卖 / 数量 / 买」：市价单。
- `dom-position` 市场深度里的持仓行与「平仓 / 撤全部 / 反手」。
- `tables` 同格的「仓位」「订单」「账户」标签。

## How to get to it (user POV)

- 市场深度里「没有能下单的账户」旁边的「连接交易账户」；账户面板空态的「连接交易账户」。
- 顶栏连接状态 →「管理连接…」→ 往下滚到「模拟盘」。
- 有账户以后：图左上角的快捷买卖钮；市场深度梯子；图表工具条的「交易面板」（宽度不够时在「»」里）。

## Driving it with agent-browser

前置：`SIM1USDT.P` 已选；这次走查允许在模拟盘上下单并平掉。

- **去连账户。** `$AB find role button click --name "连接交易账户"`。打开「连接管理」（800×580），「添加」区是展开的：七张数据源卡。
- **开模拟盘。** `$AB find role button click --name "取消"` 收起添加区，往下滚到「模拟盘」；`$AB find placeholder "账户名" fill "练手"`；`$AB find role combobox click`，`$AB find role option click --name "加密"`；`$AB find role button click --name "开模拟盘账户"`。「模拟盘」一节多出一行 `练手 · 模拟 · 加密 · 1000000 USDT`。
- **回工作台。** `$AB press Escape`。图左上角出现「卖 <价> / 1 / 买 <价>」；市场深度里「没有能下单的账户」那一行没了，多一列「我的挂单」。
- **图上市价买。** 快捷钮没有可用的名字，先挂标记：`$AB eval "(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.offsetWidth&&/^买 ?\d/.test(b.textContent.trim()));b.setAttribute('data-vb','1');return b.title})()"`（返回「市价买 1」），再 `$AB click "[data-vb='1']"`。市场深度的持仓行变成 `多 1 @ <成交价>`。
- **第二处核对。** `$AB find role tab click --name "订单"`，读那一格的文字：有一行 `已成交 · 练手 · 模拟 · SIM1USDT.P · 买入市价 · 1`。
- **平掉。** 用图上的「卖」同法下反向单（`data-vs`）；`$AB find role tab click --name "仓位"` 里写「现在没有仓位」。
- **证据。** `j4-01-connect.png`（连接管理）、`j4-04-after.png`（有账户后的工作台）、`j4-07-close.png`（平仓对话框）、`j4-08-orders.png`。

## Gotchas

- **图上的快捷买卖是一次点击就成交的市价单**：没有确认、没有提示条（2026-11-19：点完 `dialog` 是 null、提示区是空的）。只在模拟盘上走；走之前确认账户那一行写着「模拟」。
- 屏幕上不显示订单会下到哪个账户（2026-11-19：有账户以后整屏文字里没有账户名「练手」，只有订单表里有）。
- 市场深度持仓行的「平仓」会弹确认框，写「这次不会平：练手：实盘账户的下单还没接」，模拟盘的仓位用它平不掉（2026-11-19 现状）；清理用反向市价单。
- 「开模拟盘账户」在没填账户名时是灰的，没有说明；市场默认「A 股」，看着加密品种时要自己改成「加密」。
- 模拟盘账户存在本机服务里，下次还在；同名再开会多一个。
