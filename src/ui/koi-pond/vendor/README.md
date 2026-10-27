# 搬来的锦鲤池

这里的源码搬自用户 fork [`2233admin/portfolio`](https://github.com/2233admin/portfolio) 的分支 `feat/gate-moods`（提交 `3d8c838`，2026-10-27 读取）
里的 `src/app/components/koi-pond/`。基底是 Dao Ho 的 [`Dao-Ho/Design-Portfolio`](https://github.com/Dao-Ho/Design-Portfolio)
（daoho.dev 首页的字符锦鲤池，fork 的 `main` 停在提交 `7fe372a`），其上的状态联动、一石入水、鱼跃、黄金锦鲤由 Claude 在 fork 里为用户写成。
**上游没有 LICENSE 文件**，用户 2026-10-27 定「注明出处直接用」，授权说明见 [authorization.md](authorization.md)。
每个文件开头写 `SPDX-License-Identifier: LicenseRef-KoiPond-Attribution` 和上游路径。

搬了什么：`world.ts`（鱼群模拟、饲料、涟漪、一石入水的波前、鱼跃、黄金锦鲤）、`shape.ts`（鱼的外形）、`renderer.ts`（画进字符格）、
`painter.ts`（绘制记录与回放，只留 `fillText` 一路）、以及上游 `koi-pond.tsx` 里的 `PondEngine`（`pond-engine.ts`）和状态事件（`mood.ts`）。
外面一层 React 组件 [`../KoiPond.tsx`](../KoiPond.tsx) 与取 token 的 [`../koi-palette.ts`](../koi-palette.ts) 是我们写的（AGPL-3.0-only）。

没搬：字形图集模式与 `glyph-atlas.ts`（fork 里实测比 `fillText` 慢）、`bench/`、posthog 埋点、`prefers-reduced-motion` 分支
（fork 里已删，本仓库也不跟系统的减少动态效果，AGENTS.md）、浅色调色板。

## 本地改动（只这些，方便以后对着 fork 升级）

- 格式：用仓库的 Oxfmt 重排过（无分号、单引号、2 空格缩进、行宽 120；上游是分号、双引号、4 空格）。
- `world.ts`：
  - 随机数不再直接用 `Math.random`，`World` 的构造参数多一个可注入的 `random`（默认 `Math.random`，行为不变），单测靠它固定种子；
  - `clamp`、`smoothstep`、`angleDiff`、`hash3`、`TAU` 拆到 `math.ts`：上游 `shape.ts` 从 `world.ts` 引 `smoothstep`、`world.ts` 又引 `shape.ts`，是循环依赖，门禁（dependency-cruiser）不许。
- `renderer.ts`：
  - 调色板不再自带（上游的 `DARK_PALETTE` 与 `LIGHT_PALETTE` 删了），构造时传入，由 `../koi-palette.ts` 用主题 token 推出；`setTheme(isLight)` 换成 `setPalette`；
  - `setArt` 与 `ArtOptions` 删了：格子宽固定 8（`CELL_WIDTH`，用户 2026-10-27 定；上游按画布宽取 8 到 12）、画法固定为 tile 风格 + 光晕 + 无描边字符 + 尾流亮度 1；
    `ink` 风格、`halo`、`edge`、`wake`、`cell` 与 `outlineGlyph`、`INK_RAMP` 随之删掉；只留 `backdrop`（`setBackdrop`），#1352 揭开页面要用；
  - 两个主题都是深色，删掉按背景亮度分支的浅色写法；
  - 饲料落水高光从"向纯白混合"改成向 `palette.water` 混合（不写颜色字面量）；
  - 删了字形图集相关的 `setGlyphMode`。
- `painter.ts`：删了图集模式，`CellPainter` 不再有 `mode` 和 `clearCaches`，`flush` 只走 `fillText`。
- `pond-engine.ts` / `mood.ts`（出自上游 `koi-pond.tsx`）：`PondEngine` 抽成独立文件，构造参数收成一个选项对象；
  删了 `onStats`、`onRenderMs`（基准用）、`setArt`、`setTheme`、`isLight`；状态事件抽成纯函数 `enterMood`，
  好在没有 DOM 的单测里测；`setMood` 的行为不变（检查中每 1.6 秒一圈淡涟漪，连上一圈涟漪并聚拢，断开受惊并持续低迷）。

## 怎么接进界面

[`../KoiPond.tsx`](../KoiPond.tsx) 导出 `KoiPond`（`mood`、`anchor`、`leaps`、`backdrop`、`goldenChance`、`onSplashProgress`，ref 上有 `leap()`、
`spawnGolden()`、`splash()`）。配色在 `../koi-palette.ts`：从 CSS 变量读，`useThemeRevision()` 变了就重读，画布不重建（docs/design/themes.md）。
页面里要鱼避开的内容写 `data-koi-avoid`，鱼不去理的控件写 `data-koi-ignore`。

这张票（#1349）里还没有页面用它，所以 `knip.json` 把 `src/ui/koi-pond/**` 排除出死代码检查；
**#1350 接入开屏页后删掉这条排除**（连同这一段）。

## 升级

fork 有新提交时：对着 `git diff 3d8c838..<新提交> -- src/app/components/koi-pond/` 把差异手工合进来（不整目录覆盖，上面的本地改动要保留），
补 SPDX 头和上游路径，更新本文件和 `THIRD_PARTY_NOTICES.md` 里的提交号，再跑 `pnpm test`。
