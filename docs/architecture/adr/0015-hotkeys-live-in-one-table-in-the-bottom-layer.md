# 0015 — 快捷键收进最下层的一张表，按键匹配用 @tanstack/hotkeys 的纯函数

**状态：** 已采纳 · **来源：** #239（对齐表 ATAS X 11.18–11.24）

## 背景

快捷键散在十几处：工作区切换在 `shell/App.tsx`，图表的键在 `ChartBody.tsx` 里一长串 `if`，表格、自选、磁带各自判断 `ctrlKey` / `metaKey`，
菜单上标的键又是各处手写的字符串。结果是：没有地方能看全；同一个键有没有撞车只能靠读代码；macOS 上有的地方认 ⌘、有的只认 Ctrl。
设置窗口（改键、清除、恢复默认、冲突提示）要建在一张表上。

## 决定

- 新目录 `src/hotkeys/`，跟 `styles`、`logging` 并列的最底层：不依赖应用里的任何目录（规则 `app-hotkeys-is-base`）。`ui` 的规则加一条允许依赖它
  （快捷键方块要按平台显示键）；别的层本来就在它上面，不用改规则。
- `hotkey-table.ts` 是唯一出处：每项写动作 ID（`chart.resetView`）、中文名、分类（全局 / 图表 / 绘图 / 截图 / 自选 / 磁带 / 表格）、
  作用范围（全局 / 图表面板 / 表格面板 / 自选面板 / 磁带面板）、默认键（可以有几个别名）。
- 键用 `Mod+Shift+S` 的写法：`Mod` 在 macOS 是 ⌘，别处是 Ctrl；Ctrl+Tab 这类字面的 Ctrl 保持原样。
- 各处按键处理改成 `matchHotkey(event, [范围])` 得到动作 ID 再做事；菜单与提示上标的键读 `hotkeyKeys(id)` / `hotkeyText(id)`，按平台显示。
- 匹配、`Mod` 的解析、显示、冲突比较用 `@tanstack/hotkeys` 的纯函数（`matchesKeyboardEvent`、`parseHotkey`、`formatForDisplay`、`areHotkeysEqual`），
  版本固定。不用它的全局管理器：监听仍然挂在原来的地方。

- 用户改过的键（设置 › 快捷键）存进个人偏好 `Prefs.hotkeys`（跟账户走，所有工作区共用），只记改过的动作，空数组是清除。
  `hotkeys/bindings.ts` 里有它的一份镜像（同显示时区的 `time/current.ts`，由 `workspace/follow-hotkeys.ts` 写），按键匹配和 `hotkeyKeys` / `hotkeyText`
  一律经 `keysOf(id)` 读：改过的优先，没改过的用表里的默认键。改键用库的 `HotkeyRecorder`（按字符录），录到的键改成表里的写法（`recordedHotkey`）再查撞车。

## 后果与取舍

- 用了一个 0.x 的库（TanStack 官方，alpha）：只用纯函数，API 变了只改 `match.ts` 一个文件；版本固定。好处是 `Mod`、macOS 上 Option 组出怪字符时回退到物理键、
  字符键隐含的 Shift、按平台显示符号都不用自己重做，它的录键器（`HotkeyRecorder`）也是设置窗口改键要用的。
- 字母键现在先按字符（`event.key`）认，认不出时（macOS 的 Option 组字、非拉丁布局）才回退到物理键；以前图表的 Alt 组合只看物理键。
  QWERTY 键盘上没有区别，AZERTY / Dvorak 上图表键跟着键帽上的字走。
- 不在表里的：控件自己的方向键与回车（列表选行、标签条、分隔条、输入框里的 Enter / Esc、对话框的确认与取消）。它们是控件的 ARIA 约定，
  不是用户会去改的命令；把它们放进表，设置窗口里会多出几十行没人想改的键（2026-10-11 用户确认不进表）。图表「直接打字开品种搜索」是兜底，也不在表里。
- 表里的键两个范围的重叠只靠单测守着：同一范围内不许撞键，面板里的键不许跟全局的键撞。用户改键时同一条规则由 `hotkeyConflicts` 当场查（任何一个平台上相等就算撞），撞了不存。
- 菜单与提示上标的键要现读：别在模块载入时把 `hotkeyKeys(...)` 抄进常量（绘图工具、足迹预设、图型菜单都改成存动作 ID 或用 getter）。

## 不变量

- `src/hotkeys/` 不依赖应用里的其他目录。
- 按键处理里不写死键；要加一个快捷键，先加到表里。
- 同一范围内没有两个动作共用一个键；每个动作都有中文名和分类（`hotkey-table.test.ts`）。
- 改过的键只经控制器的 `setHotkey` / `resetHotkeys` 写进偏好；`bindings.ts` 的镜像只有 `follow-hotkeys.ts` 和测试台写。
