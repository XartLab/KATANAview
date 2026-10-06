# 环境

## 需要

- Node.js 22.13 或更高（LTS）。
- pnpm 11.20.0（`package.json` 的 `packageManager` 固定了版本）。
- 浏览器测试要 Chromium：`pnpm exec playwright install chromium`（只装一次）。

## 装依赖

源头在 KatanaConsole 的 `packages/chart`，平时在 Console 仓库根目录装：

```bash
pnpm install --frozen-lockfile
```

单独克隆 KatanaViewChart 时在它的根目录 `pnpm install`。

## 命令

| 命令 | 做什么 |
|---|---|
| `pnpm test` | 单元测试（Vitest，Node 环境）。 |
| `pnpm typecheck` | 类型检查。 |
| `pnpm e2e` | 浏览器测试（Playwright）：画布尺寸、截图对比、交互、接口。 |
| `pnpm e2e:update` | 有意改了外观时重生成截图基线。 |

在 Console 根目录：`pnpm test` 会先跑结构检查（命名与分层）再跑全部单测；`pnpm test:e2e` 跑图表的浏览器测试。

## 截图基线只在 Linux 上比

截图基线在 Linux 上生成与比对。Windows、macOS 上只跑不比截图的部分：

```bash
pnpm e2e --ignore-snapshots --update-snapshots=none
```

这样跳过的是截图断言，不算视觉验证。
