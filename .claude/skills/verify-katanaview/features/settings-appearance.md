# 设置与外观

用户在设置里改整个应用的偏好：十页（通用、声音、提醒、外观、翻译、时区、回放、网络、快捷键、扩展），外观页换主题、涨跌颜色、减少透明度，改了马上生效。

状态：草稿。入口与对话框 2026-11-19（main `e63bf8c`，agent-browser）走过，左栏换页那一步当时没走通；这次改用 `e2e/settings-window.spec.ts` 里已验证的选择器（名为「设置页」的 `navigation` 里的 `button`，当前页带 `aria-current`），2026-11-21 没有重跑。

## Sub-features

- `settings-open` 设置对话框：左栏十页，左栏顶上能搜。
- `settings-page` 换页，当前页的钮带 `aria-current="true"`；关掉再开停在上次那一页。
- `theme-switch` 外观页换主题（Graphite / Console），根节点的 `data-theme` 跟着变。

## How to get to it (user POV)

- 左上 `K/`（「打开菜单」）→「设置…」。
- 各面板头部的齿轮是那个面板自己的设置，不是这里。

## Driving it with gstack /browse

前置：在工作台里。

- **打开设置。** `kv_click button "打开菜单"`，`kv_click menuitem "设置…"`。出现名为「设置」的对话框，第一次停在「通用」（`aria-current="true"`）。`kv_shot j5-01-settings`。
- **换页。** `kv_click button "时区" "[role=dialog]"`；`$B js "document.querySelector('[role=dialog] nav [aria-current=true]')?.textContent"` 得到「时区」。
- **关掉再开。** `kv_click button "完成" "[role=dialog]"`，对话框数为 0；再次打开仍停在「时区」。
- **换主题。** `kv_click button "外观" "[role=dialog]"`，在页里找主题选项（先 `$B snapshot -i -c -s "[role=dialog]"`）；判据：`$B js "document.documentElement.dataset.theme"` 在 `console` 与 `graphite` 之间变。
- **证据。** `kv_shot j5-02-after-page`，`kv_health j5-settings`。

## Gotchas

- 主菜单的项是 `menuitem`；要用 `snapshot` 看，不要用 `[role=menu] [role=menuitem]` 去读。
- 默认主题在 `#2140` 之前是 Console、之后是 Graphite；e2e 用的打包钉在 Console。断言主题前先读一次现值。
- 浏览器侧的偏好存在 localStorage，`kv_up` 不清它；要从头测「第一次停在通用」，先 `$B storage` 看一眼再决定。
