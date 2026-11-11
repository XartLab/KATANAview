---
name: pick-ui-library
description: 在 KatanaConsole 里要做或改一个界面件（按钮、菜单、右键菜单、弹层、对话框、页签、下拉、滑块、开关、勾选、提示、通知、表格、动效）时，决定用哪个库、怎么接。用户输入 /pick-ui-library，或你正要新写一个件、要动一个用 @base-ui/react 的文件、要加动效时使用。
---

# 选界面库

仓库的规矩（`AGENTS.md`、`docs/decisions.md`）跟这里冲突时以它们为准。这份只回答「这个件用哪个库、怎么接」。

## 定下来的分工（用户 2026-11-12 定：以 shadcn 为主，逐个换掉 Base UI）

| 要做的 | 用什么 | 在哪 |
| --- | --- | --- |
| 基础件：按钮、菜单、右键菜单、弹层、对话框、页签、下拉、滑块、开关、勾选、提示、通知、手风琴 | **shadcn/ui 的源码**（MIT），行为底座 Radix（`radix-ui`），样式 Tailwind 类 | `src/ui/shadcn/` |
| KATANA 自有件：LED、LCD 读数、点阵、角括号、锦鲤池 | 自己的组件，不换 | `src/ui/` |
| 日期、时间输入 | `react-aria-components`（已有，不换） | `src/ui/DateTimeInput.tsx` |
| 文字动效（逐字浮现、乱码解码） | GSAP，经 `TextEffect` | `src/ui/TextEffect.tsx` |
| 其余动效（入场、布局过渡、弹簧、错峰） | `motion`（已有）；shadcn 件自带的过渡写在 `src/ui/shadcn.css` | — |
| 看板网格的拖动与改大小 | `react-grid-layout` | `src/panels/analysis/BoardBody.tsx` |
| **不要再用** | `@base-ui/react`（旧的，改到哪换到哪）；animate-ui（MIT 加 Commons Clause，不收它的代码，效果自己写） | — |

## 新写一个件

1. 先看 `src/ui/shadcn/` 有没有。有就直接引 `src/ui/shadcn/<件>.tsx`，按需改它的源码（它是我们的代码，不是依赖）。
2. 没有就用 shadcn 的命令行加（配置在仓库根的 `components.json`，`ui` 别名指 `src/ui/shadcn`）：
   `pnpm dlx shadcn@4.22.2 add <件>`（2026-11-12 时发布满两周的最新版；版本写死，不用 `latest`）。加进来后：
   - 文件头补出处（shadcn/ui，MIT，读取日期），照已有的 `src/ui/shadcn/*.tsx`；`THIRD_PARTY_NOTICES.md`「收录的组件源码」一节已经覆盖 `src/ui/shadcn/`，新带进来的依赖要补进去。
   - 文件名保持 shadcn 生成的短横线小写（`dropdown-menu.tsx`），`pnpm lint:structure` 认这种写法；我们自己包的一层（如 `TaskList.tsx`）照组件命名首字母大写。
   - `pnpm lint:license` 要求源码文件有 SPDX 头：`src/ui/shadcn/` 登记为 MIT（`scripts/check-license.mjs` 的 `VENDORED`），这里的文件第一行写 `// SPDX-License-Identifier: MIT`。
3. 颜色、字体、圆角、曲线只用 token：`src/ui/shadcn.css` 的 `@theme inline` 已经把 Tailwind 的色名接到 `design/tokens.json` 生成的变量上。不写裸色值。
4. 摆进组件库展示页 `e2e/harness/components.tsx`，在那里看样子；浏览器测试也用这一页（`e2e/components-gallery.spec.ts`）。

## 把一个 Base UI 件换成 shadcn

一次换一类件（例如全部 Tooltip），一类一个提交；整批换完一个模块再开 PR（`AGENTS.md`「按模块开发」）。

1. 找用处：`rg "from '@base-ui/react/<件>'" src`。2026-11-12 的数：menu 16、context-menu 12、popover 10、dialog 5、tabs 2、slider 2、select 2、types 2、tooltip 1、toast 1，共 46 个文件。
2. 对应关系：`menu` → `dropdown-menu`；`context-menu` → `context-menu`；`popover` → `popover`；`dialog` → `dialog`（**下单确认框是核心界面，只换行为不加表演**）；`tabs` → `tabs`；`slider` → `slider`；`select` → `select`；`tooltip` → `tooltip`；`toast` → `sonner`。
3. 行为照旧：键位、焦点回到哪里、`aria-*` 名字、菜单项文案都不变；面板的改动仍走 `controller.panelAction`。原来的浏览器测试按名字找元素（`getByRole('menuitem', { name })`），换完要原样过。
4. 换完删掉 `src/ui/ui.css` 里只给这个件用的旧皮肤；最后一个用处换掉后，从 `package.json` 删 `@base-ui/react`。
5. 每换一类：`pnpm test:quick`（Windows 上它跑不起来时照它的三步手动跑）、`pnpm typecheck`、受影响的 e2e（`e2e/impact.json`）dpr-1，动了画在画布上的再加 dpr-2。

## 两个坑（#1774 试出来的）

- Tailwind 的 utilities **不能放进 `@layer`**：我们现有样式没分层，没分层的规则永远压过分了层的，类会不生效。
- 不引 preflight：shadcn 的件默认按 preflight 写，`src/ui/shadcn.css` 在带 `data-kit` 的容器和带 `data-slot` 的浮层里补了按钮去底色、边框用线色这些；新件出现浏览器原生的灰底按钮，就是没在这两种容器里。

## 加库之前

- 许可证：MIT、ISC、BSD、Apache-2.0、MPL-2.0、GPL-3.0、AGPL-3.0 能直接用（`AGENTS.md`）。不在名单里的（GSAP、Commons Clause 这类）要用户点头并记进 `docs/decisions.md` 与 `THIRD_PARTY_NOTICES.md`。
- 版本写死确切版本，取发布至少两周的那一版。
- 先查现有依赖做不做得到（`motion`、`radix-ui`、`react-aria-components` 已经在）；没人用的依赖 knip 会报，用到时再装。
