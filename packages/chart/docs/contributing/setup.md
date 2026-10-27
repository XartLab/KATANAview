# 环境

## 需要

- Node.js 使用 `.node-version` 固定的 Current 版（本次核对为 26.12.1），不是 Latest LTS。
- pnpm 12.15.0（`package.json` 的 `packageManager` 固定了版本）。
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
| `pnpm check` | 格式与代码检查（Vite+ 的 `vp check`）；`pnpm exec vp check --fix` 自动修。 |
| `pnpm test` | 单元测试（Vitest，Node 环境）。 |
| `pnpm typecheck` | 类型检查。 |
| `pnpm e2e` | 浏览器测试（Playwright）：画布尺寸、截图对比、交互、接口。 |
| `pnpm e2e:update` | 有意改了外观时重生成截图基线。 |

在 Console 根目录：`pnpm test` 会先跑格式与代码检查、结构检查（命名与分层），再跑全部单测；`pnpm test:e2e` 跑图表的浏览器测试（还有 Console 面板的截图对比）。

## 截图基线在 Playwright 官方镜像里比

字体光栅化随系统库变，同一张图换台机器会差几个百分点的像素。所以截图基线在 Playwright 官方镜像
（`mcr.microsoft.com/playwright:v1.56.1-noble`，版本跟 `@playwright/test` 一致）里生成与比对，CI 也在这个镜像里跑。

- 别的机器上只跑非截图项：`pnpm e2e --ignore-snapshots --update-snapshots=none`（跳过截图断言，不算视觉验证）。
- 本机有 Docker、能拉到这个镜像的，可以在镜像里跑完整的 `pnpm e2e`。
- 有意改了外观：给 KatanaConsole 的 PR 打上 `update-screenshots` 标签（新基线推回 PR 的分支），或在 Actions 里手动触发
  **Update screenshots**（对着自己的分支触发），它在镜像里只重写比对不过的基线
  （`--update-snapshots=changed`：重写全部会把容差内的像素噪声带进无关的图；代价是容差内的小改动留在旧图里，所以这类改动要在浏览器测试里断言画出来的内容）并推到 `ci/update-screenshots` 分支；
  把分支取下来逐张看过变了的图，再挑进自己的分支。升级 Playwright 时，镜像的版本号一起改。
