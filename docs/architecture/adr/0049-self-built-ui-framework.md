# 0049 — 自建组件框架 `@katanaview/ui`：Radix 做行为底座、shadcn 代码做起步、Tailwind v4 接 token、独立成包

**状态：** 已采纳（用户 2026-11-13 定，见 [decisions.md](../../decisions.md)） · **来源：** #1838（试做 #1774、#1777，二级菜单规矩 #1832）

**修订（2026-11-14、11-21）** 组件、token 与文档站归 XartLab/KatanaUI，本仓只维护 `src/ui/` 适配。下文 `packages/ui` 和 `@katanaview/ui` 是原方案。`@katana-ui/react` 与 `@katana-ui/tokens` 同版本按批升级，例外条件见 [AGENTS.md](../../../AGENTS.md) 和[用户决定](../../decisions.md)。

## 背景

应用里的基础件（按钮、输入、开关、勾选、菜单、对话框、提示、页签）一直是各处手写的 CSS 加 Base UI 的行为，每个件的尺寸、状态、动效各量各的，换一次 token 要翻很多文件。
#1774 试做了 Radix + shadcn + Tailwind 的组件层，#1777 把开关和勾选换了过去；要把它做成一个有边界、有规矩的框架，而不是应用里的一个目录。

## 决定

1. **独立成包。** `packages/ui`，名字 `@katanaview/ui`，私有，**MIT**（用户 2026-11-14 定「跟 rareui 一样 MIT 吧」，#1876；应用与别的包仍是 AGPL-3.0-only）。不依赖应用代码，也不依赖别的 `@katanaview/*` 包（`ui-standalone`、`chart-standalone`）。
   改 MIT 的理由：组件库要复用到别的量化项目（包括不是 AGPL 的项目），也要能给外人用；包里的代码都是我们自己写的或 shadcn/ui 的 MIT 衍生，没有 GPL / AGPL 第三方代码，版权在用户手里，可以改；包不依赖应用与别的 AGPL 的包，MIT 的包里不会混进 AGPL 的代码，`ui-standalone` 因此也是许可证的边界。rare-ui 实际是 MIT 加 Commons Clause（禁止售卖，不算 OSI 开源许可证）加署名，这里按纯 MIT，要加 Commons Clause 用户再说。`scripts/check-license.mjs` 按包认许可证（包里写 AGPL 头、包外写 MIT 头都红，`--fix` 能改写）。
   应用只从三个出口引：`@katanaview/ui`（组件）、`@katanaview/ui/ui.css`（主题与动效）、`@katanaview/ui/motion`（弹簧参数）；另有 `@katanaview/ui/tokens.css` 给 token（`ui-only-via-entry` 守着）。
2. **分层只往下依赖。** tokens → theme → lib → primitives → katana → patterns → quant → blocks（`ui-lib-below-primitives`、`ui-primitives-below-patterns`、`ui-katana-below-patterns`、`ui-patterns-below-quant`、`ui-quant-below-blocks`；`quant/` 不依赖 `katana/`，但按引用只许放在 `patterns/` 之上，以后要用 `katana/` 的件也不用动规则），展示页不被 `src/` 引（`ui-src-not-gallery`）。`patterns/` 目前只有说明。2026-11-14（#1862）加最上面的 `quant/`（出口 `@katanaview/ui/quant`，纯函数另有 `@katanaview/ui/quant/format`）：量化领域的展示件与格式化，只依赖包里下层，不依赖行情、图表包与应用，品种、精度、单位由调用方传最小的普通类型；有两个及以上调用方的才进，不另开包（一个版本、一个文档站，等真有不同发布节奏再拆）。2026-11-14（#1869）再加最上面的 `blocks/`（出口 `@katanaview/ui/blocks`）：拼面板用的积木（数据表 `DataGrid`、空态、工具条零件、估算标记），可以用下面所有层，不依赖应用；应用才有的能力（快捷键表、文案、右键菜单怎么画、问 Agent）经 `DataGridHost` 这类 context 或 props 传进来，没提供时件照常能用。应用里 `panels/kit/` 的同名件是薄适配层，提供 context 并挂旧类名钩子。
3. **行为用 Radix（`radix-ui`），起步代码用 shadcn。** 用 `shadcn add` 生成，拷进来以后归我们改：尺寸、颜色、动效按 token 与 OpenMarket 实测样式重写。起步代码文件头保留 MIT 与出处，目录进 `VENDORED`，`THIRD_PARTY_NOTICES.md` 记 shadcn/ui 与 Radix。命令行钉 4.22.2，`components.json` 在包里。
   不引整套现成组件库：换它们的皮肤比自己写还贵，行为（焦点管理、无障碍、键盘）才是该借的部分。
4. **token 搬进包。** `design/tokens.json` 仍是源，`scripts/sync-tokens.mjs` 的输出改到 `packages/ui/src/tokens/tokens.css`；三条弹簧（snappy、gentle、settle）只在 `packages/ui/src/tokens/motion.tokens.json` 定义一次，同时生成 CSS 的 `linear()` 缓动与 motion/react 的参数。
5. **Tailwind v4 只做工具类。** `@theme inline` 把 token 接成工具类名（名字不与 token 同名，免得自引用成空值）；不带 preflight，不改应用已有的基础样式；工具类不放进 `@layer`，`ui.css` 最后引入，靠次序压过旧样式。
   Tailwind 的 `outline-none` 会写 `--tw-outline-style: none` 弄坏后面的 `outline-2`，所以焦点环用 `outline-0` 打底（`lib/focus.ts`）。
6. **动效一份。** 关键帧与 `data-state` 动效在 `theme/motion.css`，缓动与时长取 `--ease-*`、`--dur-*`；不跟 `prefers-reduced-motion`（用户 2026-10 定）。
7. **文案不写进包。** 组件需要的文字由调用方传（如 Dialog 的 `closeLabel`），包里没有中文；展示页的演示文案可以有，lint 单独豁免。
8. **文档站。** `packages/ui/gallery`：左侧目录按类分组、右侧一个组件一页（`#/<件名>`），每页有实时预览（Console，页头切 Graphite）、属性表、组成、键盘，`/ui-gallery.html`（#1860 由并排的展示页改成文档站，版式照 kobra.systems/components，2026-11-14 读）。只有开发服务器（`scripts/ui-gallery-plugin.ts`）和 e2e 测试台（开发与打包预览）有；根目录的 `vp preview` 没有，正式构建里也没有。
9. **字号档类是 `font` 简写。** `cn` 里 `k-text-*` 盖掉它前面的字号、字重、行高、字距；档类之后写的 `leading-*`、`font-*` 是微调，不删档类，只有档类之后又写 `text-sm` 这样的字号才让档类整个让位（`lib/cn.ts`，单测守着）。
10. **勾选照组件卡。** 14px 凹陷方框，选中后中心 6px 强调色发光方块（LED），框换暗橙边、暗橙底（`design/katana-console/project/components/Controls/README.md`）；数值沿用 #1777 之前的皮肤，颜色取 token。
11. **开关的布局盒不变。** 外层盒 40 × 28（`--target-min`），可见轨道 34 × 18 画在里面，行高、右对齐位置、焦点环都不因迁移而变。
12. **推翻 2026-10-26 的一部分。** 当天定的「还没有组件卡的操作基础件暂时照 OpenMarket 实测样式（尺寸、圆角、白色透明度层级、阴影）」（`AGENTS.md`「产品底线」）：
    - 推翻的：这九个件（button、checkbox、switch、tooltip、popover、dialog、dropdown-menu、tabs、accordion）不再是「各处手写 CSS + Base UI 行为」，改成本包的 Radix 底座 + shadcn 起步代码 + Tailwind 类，样式落在本包的 token 与主题上；外观权威从「OpenMarket 实测」换成「组件卡优先，没有卡才照 OpenMarket」，所以勾选回到组件卡的 LED 方块，而不是 OpenMarket 的勾。
    - 保留的：没有组件卡的尺寸、圆角、透明度层级、阴影仍以 OpenMarket 实测为起点（按钮 30 高、菜单行 30 高、对话框 560 宽等），只是改写成 token 与 Tailwind 类。
    - 没动的：本包还没有的件（输入框、数字框、下拉选择、分段、工具条）仍按 2026-10-26 的规矩；`AGENTS.md` 里那一句的措辞等这些件都迁完再改。

13. **KATANA 自有件也进包（#1860）。** 状态灯、LCD 读数窗、点阵、滚动数字、徽标、快捷键方块、数字框、日期时间框、加载骨架从 `src/ui/` 搬进 `packages/ui/src/katana/`（不放 `primitives/`：那里按许可证检查整个是 shadcn 的 MIT 衍生，这些是我们写的，也是 MIT，但要和 shadcn 的衍生分开放；分层上在 primitives 之上、patterns 之下），样子与行为不变，皮肤是 `theme/*.css` 里原样搬来的普通 CSS（类名 `k-*` 保留）；`src/ui/<件>.tsx` 留作适配层，补上应用的耦合（市场包的徽标、热键表、界面语言的文字），调用处不改。包里没有中文，文字由调用方传。

## 取舍

- **文件名保持 shadcn 的短横线小写。** 应用里组件文件首字母大写（`check-components.mjs`），但那条只扫应用的 `src/`；包里照 `shadcn add` 生成的名字，以后更新起步代码时 diff 干净。
- **`ui.css` 不含 token。** token 与主题要分开引（应用先引 token、最后引 `ui.css`），因为 token 在应用里还被不走 Tailwind 的 CSS 用，且引入次序要由应用定。
- **测试放 `src/primitives.test.tsx`。** `primitives/` 是 MIT 衍生目录，测试是我们的文件，放在它外面。
- **迁移不一次做完。** 本次只换 Toggle 与 Checkbox 两个调用方；其余旧基础件以后一件一件换，不写兼容层（存档版本变了直接换）。
- **与 TaskList 样板的关系。** #1774 的任务清单只是演示，没有调用方，没搬进来。

## 没定、留给后面的

- `patterns/` 里放什么、什么时候从应用里抽（等有第二个调用方再抽）。
- 其余旧基础件（输入框、数字框、下拉选择、分段、工具条）的迁移次序。
- 应用里想直接用 Tailwind 类时 `@source` 怎么配。
