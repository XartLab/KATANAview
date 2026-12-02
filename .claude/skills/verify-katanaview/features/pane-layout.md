# 格子与面板

工作区是分格布局，每格放一个或几个面板。用户加面板、在同格的面板之间切、最大化一格、关面板、拖面板重排，都在格子头和面板菜单里。

状态：草稿。命令沿用 2026-11-19（main `e63bf8c`，agent-browser）的走查，改成了 `$B` 写法，2026-11-21 没有重跑；`#2139` 之后头部与标签条的结构有变，走之前先 `$B snapshot -i -c` 核对。

## Sub-features

- `pane-add` 顶栏「新建 → 新面板」的目录：加到当前焦点格，成为新标签。目录按组分段（表格、工具、面板……，组头带计数），顶部写「本工作区 N 个面板」（#2280）。
- `pane-catalog-search` 目录顶部的搜索框：跨组搜名字与别名（面板种类、工具编号、扩展包名），例：`positions` 命中「仓位」。
- `pane-catalog-open` 已经开着的面板右边绿点加「已开」；点「已开」跳到那一格、切到那个页签，菜单收起。
- `pane-catalog-drag` 从「新面板」「添加面板」的目录把一项拖进格子（落点同 `pane-drag`），算一步布局改动、可撤销；「替换面板」里的目录不能拖。
- `pane-title` 格子里只有一个面板时，头部左边写面板名字（#2281）；图表、自选、分析面板的工具条自带标题，不重复写。
- `pane-tabs` 同格几个面板之间切换、关闭。
- `pane-menu` 格子头的「⋮」与头部右键是同一个面板菜单（设置、联动组、重命名、替换、克隆、移动、打开到新窗口、关闭）。
- `pane-max` 最大化 / 还原一格。
- `pane-drag` 按住头部或标签拖到别的格子：五个落点（四边拆格、中间并成标签）。

## How to get to it (user POV)

- 顶栏工作区标签右边的「新建」（+）→「新面板」。
- 空格子里的「选择一个面板」。
- 格子头右边的「面板菜单」（⋮）、头部右键、工具条空白处右键。
- 双击格子头最大化。
- 撤销、重做布局与恢复默认布局见 [布局撤销与恢复默认](layout-history.md)；从模板建工作区见 [从模板新建与存为模板](workspace-templates.md)。
- 键盘：焦点在标签上时左右方向键切换、Delete 关闭。

## Driving it with gstack /browse

前置：在工作台里，默认工作区。选择器抄 `e2e/journeys/j01-first-open.spec.ts` 第二条和 `e2e/journeys/j12-multi-window.spec.ts`。

- **打开目录。** `kv_click button "新建"`，`kv_click menuitem "新面板"`。出现带搜索框的面板列表，有几项写着「未实装」。`kv_shot j3-01-catalog`。
- **加一个面板。** 先点一下要加到的那一格，再在目录里 `kv_click menuitem "Smart Tape"`（e2e 用 `exact: true`，名字别写成能撞上别项的子串）。那一格多一个标签并选中它，面板名带当前品种、头部有「联动组 A」。
- **切标签。** `kv_click tab "仓位"`。那一格的名字变成 `仓位（窗格 4）`。
- **面板菜单。** `kv_click button "面板菜单"`（点到的是第一格的）；`$B snapshot -i -c` 读菜单项。
- **最大化。** 走面板菜单「最大化」；最大化以后头部有「还原」。
- **证据。** `kv_shot j3-02-after-add`，`kv_health j3-pane-layout`。

下面四步是 2026-11-24（main `66470aa`）用 agent-browser 实跑的，还没改成 `$B`；照走要先 `. .claude/skills/verify-katanaview/scripts/ab-env.sh`：

- **目录分组、搜索、已开。** 打开目录后 `$AB snapshot -i -c | grep 跳到已开`：每个开着的面板一个 `menuitem "跳到已开的<名字>"`。焦点在搜索框里，`$AB keyboard type "positions"`：只剩「仓位」一项。
- **跳到已开的面板。** 点 `跳到已开的账户` 的 ref：菜单收起，账户那一格得到焦点，页签「账户」选中。
- **从目录拖进格子。** 读目录里「帮助」一项的坐标，`$AB mouse move x y`、`$AB mouse down`，分 8 步 `$AB mouse move` 到图表格中间，`$AB mouse up`。图表那一格变成「图表 / 帮助」两个页签；blur 后 Ctrl+Z，「帮助」页签没了。
- **单面板的头部名字。** `$AB eval "JSON.stringify([...document.querySelectorAll('.kc-pane')].map(p=>p.querySelector('.kc-pane-title')?.textContent??null))"`：默认工作区是 `[null,null,"品种详情",null]`（图表、自选自带标题，叠了页签的第四格不写）。

## Gotchas

- 「新面板」加到的是**当前焦点格**，没先点目标格，面板就落在上一次点过的格子里。
- 切标签会按新面板重建整格，上一步拿到的 `@e` 引用全部失效，重新 `snapshot`。
- 拖动要真实的按下 / 移动 / 松开，移动不到 4px 不算拖；一步到位的拖拽（agent-browser 的 `drag`）会被当成点击，用 `mouse down / move / up` 分步走。拖放的断言看 `e2e/pane-tab-reorder.spec.ts`，不要在这里凑。
- `kv_click button "关闭"` 会点到第一格的关闭，把图表关掉；要关别的格先限定范围。
- 目录里的「已开」本身是一个菜单项：读目录项文字时会多出单独的「已开」，数项数时去掉它。