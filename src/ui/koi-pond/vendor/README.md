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
  - 删了只写不读的 `dimBoxes` 字段（`setDimBoxes` 直接改 `cellDim`），Oxlint 1.98 报未用的私有成员。
- `painter.ts`：删了图集模式，`CellPainter` 不再有 `mode` 和 `clearCaches`，`flush` 只走 `fillText`。
- `pond-engine.ts` / `mood.ts`（出自上游 `koi-pond.tsx`）：`PondEngine` 抽成独立文件，构造参数收成一个选项对象；
  删了 `onStats`、`onRenderMs`（基准用）、`setArt`、`setTheme`、`isLight`；状态事件抽成纯函数 `enterMood`，
  好在没有 DOM 的单测里测；`setMood` 的行为不变（检查中每 1.6 秒一圈淡涟漪，连上一圈涟漪并聚拢，断开沉底聚拢并持续低迷，见下面「风水」）。

## 风水（用户 2026-10-28 定，#1385）

上游的池子数鱼按屏幕面积（3 到 6 条，宽屏再加两条幼鱼），鱼会游出半个身子，一石入水和断线都把鱼吓跑。按鱼池风水的传统说法改成：

- **九鲤**：数目固定九条，不随屏幕大小变；八条红白（kohaku / sanke / tancho 随机），最后一条是乌鲤（新品种 `karasu`，通身墨黑，`renderer.ts` 里不留白色腹边与尾柄，调色板多一个 `karasu`，由 `../koi-palette.ts` 从 token 推）。九条比原来多，单条身长取基准长度的 0.55 到 0.85 倍（原来 0.6 到 1，没有幼鱼）。
- **金鲤替换不加条**：彩蛋与 `spawnGolden()` 换掉一条红白（不换乌鲤），池里始终九条。
- **鱼可以游出画面再回来**（用户 2026-10-28 定，推翻先前的「鱼不出画面」：九条都在画面里太挤）：九条鱼在比画面大一圈（外圈宽两个身长）的水里巡游，每条隔一阵换一个目标点，一半多在画面外、画面内的目标多停一会儿，长时间平均画面里约三四条；鱼游得慢（横穿一屏约一分钟），出画面走离鱼头最近的边、在外面多待一会。奇数号鱼开场在画面外，头和每个身体节点另有一道硬墙，出不了外圈。页面文字每行各自一个避让框（`MERGE_GAP_PX` 12），鱼能从行间穿过；鱼游到字下面的可见度 `DIM_UNDER_CONTENT` 从 0.15 提到 0.25。
- **一石入水不冲散**：浪过处鱼转头朝落点、往深处沉（不再受惊外逃）。
- **断线不四散**：`World.scatter` 换成 `World.settle`，鱼沉到深处，慢慢聚向锚点附近绕着游，游得比平时慢；重新连上时聚拢解散、鱼浮起来、照旧一圈涟漪。

## 怎么接进界面

[`../KoiPond.tsx`](../KoiPond.tsx) 导出 `KoiPond`（`mood`、`anchor`、`leaps`、`backdrop`、`goldenChance`、`onSplashProgress`，ref 上有 `leap()`、
`spawnGolden()`、`splash()`）。配色在 `../koi-palette.ts`：从 CSS 变量读，`useThemeRevision()` 变了就重读，画布不重建（docs/design/themes.md）。
页面里要鱼避开的内容写 `data-koi-avoid`，鱼不去理的控件写 `data-koi-ignore`。

开屏页（`src/shell/Gate.tsx`，#1350）在用它：`mood` 跟本机服务的连接状态走，`leaps` 开着。

## 升级

fork 有新提交时：对着 `git diff 3d8c838..<新提交> -- src/app/components/koi-pond/` 把差异手工合进来（不整目录覆盖，上面的本地改动要保留），
补 SPDX 头和上游路径，更新本文件和 `THIRD_PARTY_NOTICES.md` 里的提交号，再跑 `pnpm test`。
