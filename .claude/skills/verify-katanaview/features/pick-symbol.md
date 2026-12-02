# 选品种

用户给一张图（或别的看品种的面板）选品种；同一个联动组里的面板一起换。第一次选是大的「品种搜索」对话框，选过以后点头部的品种钮是小的「快速换品种」浮层。

状态：2026-11-21，main `d7de3946`，`$B` 实跑过。

## Sub-features

- `symbol-search` 品种搜索对话框：搜索框、分类页签、左栏筛选、结果行。
- `symbol-quick` 快速换品种浮层：最近、标签筛选、结果行。
- `symbol-type` 焦点在图上时直接打字就开始搜。
- `symbol-link` 联动组里别的面板（品种详情、市场深度）跟着换。
- `symbol-empty` 没有匹配时的空态。

## How to get to it (user POV)

- 图表头部最左的品种钮（没选时叫「选择品种」，选了以后是「品种：SIM1USDT-PERP.SIM」这样的名字）。
- 图表、品种详情、市场深度空态里的「选择品种」钮；市场深度头部的品种钮。
- 焦点在图上时直接打字。
- 自选面板里点一行。

## Driving it with gstack /browse

前置：在工作台里，「模拟行情」已连接（[首次打开与连接](first-open-connect.md)）。`$B console --clear; $B network --clear`。

- **打开搜索。** `kv_click button "选择品种"`（点的是屏幕上第一个，图表头部那个）。出现「品种搜索」对话框，搜索框有焦点。`kv_shot j2-01-search-dialog`。
- **用键盘选。** `$B type "SIM1"`，等结果只剩 `SIM1`，`$B press Enter`。图换成 SIM1：`$B js "[...document.querySelectorAll('.kc-panel')].map(p=>p.getAttribute('aria-label'))"` 得到 `SIM1USDT.P（窗格 1）`、`自选（窗格 2）`、`品种详情 SIM1USDT.P（窗格 3）`、`市场深度 SIM1USDT.P（窗格 4）`（联动）。**再读一次对话框**：`$B js "[...document.querySelectorAll('[role=dialog]')].map(d=>d.getAttribute('aria-label'))"` 应该是 `[]`（现状见 Gotchas）。`kv_shot j2-02-after-enter`。
- **快速换。** 先 `$B press Escape` 收掉浮层，`kv_click button "品种：SIM1"`，`kv_click_text SIM2 "[role=dialog]"`。浮层关掉，四个面板的名字都换成 `SIM2USDT.P`。`kv_shot j2-03-quick-switch-sim2`。
- **没有匹配。** 打开搜索，`$B type "zzzqq"`，对话框里写「没有匹配的品种」和「换个关键词，或者放宽左边的筛选。」。`$B press Escape` 先清查询，再按一次才关对话框。
- **收账。** `kv_health j2-pick-symbol`。

## Gotchas

- **键盘选完以后「快速换品种」浮层开着**（2026-11-19 main `e63bf8c` 与 2026-11-21 main `d7de3946` 都复现，真实按键）：Enter 选中品种后图换了，但头部品种钮上弹出快速换品种浮层（对话框名「快速换品种」），要再按一次 Esc。鼠标点结果行不会。走键盘路径时 `[]` 那一步会红，是产品的问题，不是脚本的问题。
- 用 `el.click()` 合成点击快速换品种里的行，浮层可能不关；用 `kv_click_text`（真实点击）。
- 搜 `SIM3` 按 Enter 选到的是现货 `SIM3USDT`，不是永续；要永续得看清结果行再选。
- 屏幕上叫「选择品种 / 添加品种」的钮在第一屏有好几个，`kv_click button "选择品种"` 点的是第一个。
- 只开模拟行情时搜索里没有「品种目录没取到」这类币安黄字；开了 `KV_LIVE=1` 且币安连不上才会有。
