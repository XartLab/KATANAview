---
name: design-system
description: KATANAview 的界面由哪几层组成、做一块界面该用哪个现成件、哪些写法会被检查拦下。新建或改任何看得见的东西（面板、弹窗、表格、按钮、文案、空状态）之前读。
---

# KATANAview 的设计系统

## 分层

从下往上，只许上层用下层：

1. `@katana-ui/tokens`：颜色、字号、间距、时长。源头在 XartLab/KatanaUI。
2. `@katana-ui/react`：通用件和行情件。用法读 `node_modules/@katana-ui/react/skills/using-katana-ui/SKILL.md`，参数读同包 `api/*.d.ts`，不猜。
3. `src/ui/`：给第 2 层挂上本应用的文案、时区、外观。不在这里从零做新件。
4. `src/panels/kit/`：面板共用的壳：工具条、设置、空状态、品种状态。
5. `src/analysis/adapters/`、`src/panels/<种类>/`：具体的分析件和面板。

只有一处用的件放在用它的面板旁边；第二处要用，就搬进组件库。

## 先用现成的

| 要做 | 用 |
| --- | --- |
| 按钮、只有图标的按钮 | `src/ui/Button`、`src/ui/IconButton`（后者必须有名字） |
| 文字、数字、选择、分段、开关、勾选 | `src/ui/` 的 `TextInput`、`NumberInput`、`Select`、`Segmented`、`Toggle`、`Checkbox` |
| 弹窗 | `src/ui/ConsoleDialog` |
| 表格 | 分析件用 `src/analysis/adapters/DataTable`，别处用 `@katana-ui/react/blocks` 的 `DataGrid` |
| 面板没东西可看 | `src/panels/kit/PanelState`；看一个品种的用 `kit/symbol/SymbolState` |
| 取不到的原因 | `src/ui/ReasonText` |
| 数据停住了 | `src/ui/StaleNote`，留着最后一次好的画面 |
| 口径、算法说明 | `src/analysis/adapters/RuleInfo`，收进 ⓘ |
| 按钮等一个请求 | `Button` 的 `pending`，字和宽度不变 |

## 约定

- 样子是带类型的参数（`variant="danger"`），不是 `isDanger` 这种开关，也不在用的地方改颜色。
- 外面传的 `className` 只管位置：外边距、宽、摆放。
- 一格只写数和短标签。超过 40 个字的说明收进 ⓘ。下单、撤单、平仓、止损、急停的确认文字不许收、不许改。
- 界面只写中文，英文条目留空（`AGENTS.md`）。

## 每块界面都要过的四种情况

- **很窄**：320×300 里「⋮」看得见，图不压字，放不下就滚。
- **很长**：带 `*ST` 的名字、十几个字的板块、上万亿的金额。切掉的字要有省略号，悬停看得到全文。
- **没有**：用一句话说为什么没有，不只画一个「—」，也不留「--板」这种半句话。
- **还没到**：先占好位置再等数据，数据到了下面的东西不许跳。

`pnpm sweep:panels <面板>` 会照这四种打开面板，列出毛病并截图。交之前自己看一遍截图。

## 会被拦下的写法

- 手写 `<button>`、`<input>`、`<select>`、`<textarea>`、`<table>`：总数只许降（`lint:ratchet`）。
- 做一个跟组件库同名的件（`lint:ratchet` 的 `libraryTwins`）。现有的换掉一个，就从名单里删一个。
- 写死颜色、`transition: all`、`word-break: break-all`、没定义的变量（`lint:design`）。
- 写死字号、字体，间距不在刻度上（`lint:structure`）。
- 文字按钮做成胶囊（`lint:structure`）。
- 从组件库的内部文件引用，不走出口（`lint:structure`）。

例外写进各自的名单并带理由，不关检查。

## 东西在哪

- 有哪些面板：`src/panels/catalog.ts`；加面板：`docs/contributing/adding-a-panel.md`。
- 样式：`src/ui/ui.css` 是件的皮肤，`src/styles/` 是各面板的；主题说明在 `docs/design/themes.md`，字号在 `docs/design/typography.md`。
- 交互和动效的手艺：`docs/agents/ui-skills.md` 说明什么时候读哪一份。

## 保持准确

改了上面提到的件、检查或位置，同一个 PR 里改这份。
