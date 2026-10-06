# 环境

## 需要

- Node.js 22.13 或更高（LTS）。
- pnpm 11.20.0（`package.json` 的 `packageManager` 固定了版本）。
- 浏览器测试要 Chromium：`pnpm --filter @katanaview/chart exec playwright install chromium`（只装一次）。

## 命令

| 命令 | 做什么 |
|---|---|
| `pnpm install --frozen-lockfile` | 装依赖。 |
| `pnpm dev` | 同步设计 token，起开发服务器。 |
| `pnpm lint:structure` | 结构检查：ls-lint 查命名、`scripts/check-components.mjs` 查组件文件、dependency-cruiser 查依赖方向。 |
| `pnpm test` | 先跑结构检查，再跑应用、图表、市场包的单测。 |
| `pnpm typecheck` | 应用与图表的类型检查。 |
| `pnpm test:e2e` | 图表的浏览器测试。 |
| `pnpm build` | 同步设计 token、类型检查、构建应用。 |

截图基线只在 Linux 上生成与比对；Windows、macOS 上跑
`pnpm --filter @katanaview/chart e2e --ignore-snapshots --update-snapshots=none`，跳过截图断言（不算视觉验证）。

## 依赖与安装脚本

pnpm 11 默认不跑依赖的安装脚本，要在 `pnpm-workspace.yaml` 的 `allowBuilds` 里逐个表态。`@swc/core` 设为 `false`：
它的安装脚本只是校验原生包，原生包走可选依赖已经装好。加新依赖遇到 `ERR_PNPM_IGNORED_BUILDS` 时照此处理，写明理由。
