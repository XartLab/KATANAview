# 0049 — 自建组件框架 `@katanaview/ui`：Radix 做行为底座、shadcn 代码做起步、Tailwind v4 接 token、独立成包

**状态：** 已采纳（用户 2026-11-13 定，见 [decisions.md](../../decisions.md)） · **来源：** #1838（试做 #1774、#1777，二级菜单规矩 #1832）

## 背景

应用里的基础件（按钮、输入、开关、勾选、菜单、对话框、提示、页签）一直是各处手写的 CSS 加 Base UI 的行为，每个件的尺寸、状态、动效各量各的，换一次 token 要翻很多文件。
#1774 试做了 Radix + shadcn + Tailwind 的组件层，#1777 把开关和勾选换了过去；要把它做成一个有边界、有规矩的框架，而不是应用里的一个目录。

## 决定

1. **独立成包。** `packages/ui`，名字 `@katanaview/ui`，私有，AGPL-3.0-only。不依赖应用代码，也不依赖别的 `@katanaview/*` 包（`ui-standalone`、`chart-standalone`）。
   应用只从三个出口引：`@katanaview/ui`（组件）、`@katanaview/ui/ui.css`（主题与动效）、`@katanaview/ui/motion`（弹簧参数）；另有 `@katanaview/ui/tokens.css` 给 token（`ui-only-via-entry` 守着）。
2. **分层只往下依赖。** tokens → theme → lib → primitives → patterns（`ui-lib-below-primitives`、`ui-primitives-below-patterns`），展示页不被 `src/` 引（`ui-src-not-gallery`）。`patterns/` 目前只有说明。
3. **行为用 Radix（`radix-ui`），起步代码用 shadcn。** 用 `shadcn add` 生成，拷进来以后归我们改：尺寸、颜色、动效按 token 与 OpenMarket 实测样式重写。起步代码文件头保留 MIT 与出处，目录进 `VENDORED`，`THIRD_PARTY_NOTICES.md` 记 shadcn/ui 与 Radix。命令行钉 4.22.2，`components.json` 在包里。
   不引整套现成组件库：换它们的皮肤比自己写还贵，行为（焦点管理、无障碍、键盘）才是该借的部分。
4. **token 搬进包。** `design/tokens.json` 仍是源，`scripts/sync-tokens.mjs` 的输出改到 `packages/ui/src/tokens/tokens.css`；三条弹簧（snappy、gentle、settle）只在 `packages/ui/src/tokens/motion.tokens.json` 定义一次，同时生成 CSS 的 `linear()` 缓动与 motion/react 的参数。
5. **Tailwind v4 只做工具类。** `@theme inline` 把 token 接成工具类名（名字不与 token 同名，免得自引用成空值）；不带 preflight，不改应用已有的基础样式；工具类不放进 `@layer`，`ui.css` 最后引入，靠次序压过旧样式。
   Tailwind 的 `outline-none` 会写 `--tw-outline-style: none` 弄坏后面的 `outline-2`，所以焦点环用 `outline-0` 打底（`lib/focus.ts`）。
6. **动效一份。** 关键帧与 `data-state` 动效在 `theme/motion.css`，缓动与时长取 `--ease-*`、`--dur-*`；不跟 `prefers-reduced-motion`（用户 2026-10 定）。
7. **文案不写进包。** 组件需要的文字由调用方传（如 Dialog 的 `closeLabel`），包里没有中文；展示页的演示文案可以有，lint 单独豁免。
8. **展示页。** `packages/ui/gallery`：每个件的各个状态 × Console 与 Graphite，开发服务器与预览服务器的 `/ui-gallery.html`，正式构建没有。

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
