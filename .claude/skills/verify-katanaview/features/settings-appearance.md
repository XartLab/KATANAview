---
id: settings-appearance
entry: 主菜单 → 设置 → 外观
journey: none
parity: []
---
# 设置与外观

用户在设置里改整个应用的偏好；外观页换主题（Graphite / Console）、涨跌颜色、减少透明度，改了马上生效。

## Sub-features

- `settings-open` 设置对话框：左栏十页（通用、声音、提醒、外观、翻译、时区、回放、网络、快捷键、扩展），左栏顶上能搜。
- `theme-switch` 外观页换主题，根节点的 `data-theme` 跟着变。

## How to get to it (user POV)

- 左上 `K/`（「打开菜单」）→「设置…」。
- 各面板头部的齿轮是那个面板自己的设置，不是这里。

## Driving it with agent-browser

前置：在工作台里。

- **打开设置。** `$AB find role button click --name "打开菜单"`，`$AB find role menuitem click --name "设置…"`。出现「设置」对话框（2026-11-19：760×540），默认在「通用」页。
- **到外观页。** 未走完：`$AB find text "外观" click` 没有切过去（2026-11-19），左栏那一项的角色和名字要先用 `$AB snapshot -i -c` 看清再写命令。
- **换主题。** 未走完。成功的判据：`$AB eval "document.documentElement.dataset.theme"` 从 `console` 变成 `graphite`，`ab_facts` 的 `theme` 同步变。
- **证据。** `j5-01-settings.png`。

## Gotchas

- 主菜单的项是 `menuitem`，用 `[role=menu] [role=menuitem]` 的选择器读不到（菜单不是 `role=menu` 的后代结构），用 `snapshot` 看。
- 默认主题在 #2140 之前是 Console、之后是 Graphite；e2e 用的打包钉在 Console。断言主题前先读一次现值。
