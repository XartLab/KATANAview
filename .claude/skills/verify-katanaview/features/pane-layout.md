---
id: pane-layout
entry: 格子头与面板菜单、顶栏「新建」
journey: none
parity: []
---
# 格子与面板

工作区是分格布局，每格放一个或几个面板。用户加面板、在同格的面板之间切、最大化一格、关面板、拖面板重排，都在格子头和面板菜单里。

## Sub-features

- `pane-add` 顶栏「新建 → 新面板」的目录：加到当前焦点格，成为新标签。
- `pane-tabs` 同格几个面板之间切换、关闭。
- `pane-menu` 格子头的「⋮」与头部右键是同一个面板菜单（设置、联动组、重命名、替换、克隆、移动、打开到新窗口、关闭）。
- `pane-max` 最大化 / 还原一格。
- `pane-drag` 按住头部或标签拖到别的格子：五个落点（四边拆格、中间并成标签）。

## How to get to it (user POV)

- 顶栏工作区标签右边的「新建」（+）→「新面板」。
- 空格子里的「选择一个面板」。
- 格子头右边的「面板菜单」（⋮）、头部右键、工具条空白处右键。
- 双击格子头最大化。
- 键盘：焦点在标签上时左右方向键切换、Delete 关闭。

## Driving it with agent-browser

前置：在工作台里，默认工作区。

- **打开目录。** `$AB find role button click --name "新建"`，`$AB find role menuitem click --name "新面板"`。出现带搜索框的面板列表（2026-11-19：51 项，其中 8 项写着「未实装」，列表总高 1859px、一屏放不下，每行右边一个图钉）。
- **加一个面板。** 先点一下要加到的那一格，再在目录里 `$AB find text "交易日志" click`。那一格多一个标签并选中它。
- **切标签。** `$AB find role tab click --name "仓位"`。那一格的名字变成 `仓位（窗格 4）`。
- **面板菜单。** `$AB find role button click --name "面板菜单"`（点到的是第一格的）；`$AB eval "[...document.querySelectorAll('[role=menu] [role=menuitem]')].map(m=>m.textContent.trim()).join(' | ')"` 读菜单项。
- **最大化。** main 上：`$AB find role button click --name "最大化"`；#2139 之后头部没有这个钮，走面板菜单「最大化」，最大化以后头部有「还原」。
- **量壳。** `ab_facts`：每格的 `header`、`bottomTabs`、`buttons`。2026-11-19 main：头 40、叠了面板的格子底部标签条 24；#2139 之后 `bottomTabs` 是 0、标签在头部里。
- **证据。** `$AB screenshot ./$VERIFY_OUT/j3-01-catalog.png`。

## Gotchas

- 「新面板」加到的是**当前焦点格**，目录里不写会加到哪一格；没先点目标格，面板就落在上一次点过的格子里。
- 切标签会按新面板重建整格，上一步拿到的 `@ref` 全部失效，重新 `snapshot`。
- 拖动要真实的按下 / 移动 / 松开，移动不到 4px 不算拖；agent-browser 的 `drag` 一步到位，可能被当成点击。拖放的像素断言用 `e2e/pane-dock.spec.ts`。
- `find role button --name "关闭"` 会点到第一格的关闭，把图表关掉。
