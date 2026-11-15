# 环境

## 需要

- Node.js 22.13 或更高（LTS）。
- pnpm 11.20.0（`package.json` 的 `packageManager` 固定了版本）。
- 浏览器测试要 Chromium：`bun x playwright install chromium`（只装一次）。

## 装依赖

源头在 KatanaConsole 的 `packages/chart`，平时在 Console 仓库根目录装：

```bash
bun install --frozen-lockfile
```

单独克隆 KatanaViewChart 时在它的根目录 `bun install`。

## 命令

| 命令 | 做什么 |
|---|---|
| `pnpm check` | 格式与代码检查（Vite+ 的 `vp check`）；`bun x vp check --fix` 自动修。 |
| `bun run test` | 单元测试（Vitest，Node 环境）。 |
| `bun run typecheck` | 类型检查。 |
| `pnpm e2e` | 浏览器测试（Playwright）：画布尺寸、像素断言、交互、接口。 |

在 Console 根目录：`bun run test` 会先跑格式与代码检查、结构检查（命名与分层），再跑全部单测；`bun run test:e2e` 跑图表的浏览器测试（还有 Console 面板的画布像素断言）。

## 浏览器测试不比截图

浏览器测试不比截图基线（用户 2026-10-28 定：基线让 CI 太慢、带宽不够）。画面用读画布像素断言（颜色、位置、长度），不依赖字体光栅化，在哪台机器上跑结果都一样；
做法见 [测试](testing.md)。看画面用 `page.screenshot({ path })` 存到本地自己看，不进仓库、不比对。
