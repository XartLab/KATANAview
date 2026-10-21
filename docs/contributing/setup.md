# 环境

## 需要

- Node.js 22.13 或更高（LTS）。
- pnpm 11.20.0（`package.json` 的 `packageManager` 固定了版本）。
- 浏览器测试要 Chromium：`pnpm --filter @katanaview/chart exec playwright install chromium`（只装一次）。
- 浏览器里验证用 agent-browser（开发依赖，装依赖时就有）；它找本机的 Chrome，找不到时加 `--executable-path <chrome>`。见 [测试](testing.md#浏览器里验证用什么)。

## 命令

| 命令 | 做什么 |
|---|---|
| `pnpm install --frozen-lockfile` | 装依赖。 |
| `pnpm dev` | 同步设计 token，起开发服务器（不带服务，没有任何数据源，面板显示空态）。 |
| `pnpm dev:all` | 一起起开发服务器和本机服务（开发入口，服务带模拟行情源，前端唯一的行情来源），日志加来源前缀；任何一个退出就把另一个也停掉。浏览器里验证真实页面就用它。 |
| `pnpm dev:service` | 独立起本机服务，开发服务器里的界面连它；`pnpm desktop:*` 是桌面外壳的命令，见[桌面外壳与本机服务](desktop.md)。 |
| `pnpm lint:structure` | 结构检查：ls-lint 查命名、`scripts/check-components.mjs` 查组件文件、dependency-cruiser 查依赖方向。 |
| `pnpm lint:docs` | 文档链接检查：全部 Markdown 的相对链接与标题锚点都要指得到。 |
| `pnpm lint:dead` | 死代码检查（knip）：没人用的文件、导出、依赖都报错；入口与例外写在 `knip.json`。 |
| `pnpm test` | 先跑格式与代码检查（`vp check`）、结构检查与文档链接检查，再跑应用、图表、市场包的单测。 |
| `pnpm exec vp check --fix` | 按 `vite.config.ts` 的 `fmt` 格式化，能自动修的代码检查提示一并修掉。 |
| `pnpm typecheck` | 使用 tsc-rs 串行检查应用、图表、本机服务与桌面外壳；市场包源码包含在应用检查中。 |
| `pnpm test:e2e` | 浏览器测试：图表的，加上面板的截图对比（`e2e/`）。 |
| `pnpm build` | 同步设计 token、类型检查、构建应用。 |

截图基线在 Playwright 官方镜像（`mcr.microsoft.com/playwright:v1.56.1-noble`）里生成与比对，CI 也在这个镜像里跑；别的机器上跑
`pnpm --filter @katanaview/chart e2e --ignore-snapshots --update-snapshots=none`，跳过截图断言（不算视觉验证）。
有意改了外观时触发 Update screenshots 工作流，见 [图表的环境](../../packages/chart/docs/contributing/setup.md)。

## 工具链

开发、构建、单测走 [Vite+](https://viteplus.dev)（`vp`，#188）：一个依赖里打包了 Vite、Vitest、Oxlint、Oxfmt。脚本照旧用
`pnpm dev` / `pnpm build` / `pnpm test`，里面调的是 `vp dev` / `vp build` / `vp test`；单测从 `vite-plus/test` 引 `describe`、`expect`、`vi`，
配置从 `vite-plus` 引 `defineConfig`。`pnpm exec vp preview` 只能看打包产物的静态外观，连不上本机服务（浏览器只在开发服务器里发现服务，见 [本机服务](../architecture/local-service.md)）；要看行情用 `pnpm dev:all`。`pnpm exec vp toolchain` 看各工具的版本。

版本钉在 `pnpm-workspace.yaml` 的 `catalog`（`vite` 换成 Vite+ 自带的 `@voidzero-dev/vite-plus-core`，插件的 vite 对等依赖也指向它）。
`packages/chart` 要能单独成仓库，它的 `package.json` 里写明版本，升级时一起改。升级照 Vite+ 的做法：改了版本后跑
`pnpm exec vp migrate`，它只对齐工具链的版本。

## 依赖与安装脚本

pnpm 11 默认不跑依赖的安装脚本，要在 `pnpm-workspace.yaml` 的 `allowBuilds` 里逐个表态。`agent-browser` 设为 `false`：
原生二进制随包发布，安装脚本只补执行位，包装脚本 `bin/agent-browser.js` 运行时自己会补。加新依赖遇到 `ERR_PNPM_IGNORED_BUILDS`
时照此处理，写明理由。

dependency-cruiser 用 TypeScript 的编译器接口分出 `import type`，TypeScript 7 没有这套接口；`pnpm-workspace.yaml` 的
`packageExtensions` 只给它配一份 TypeScript 6（#281），不改解析器或结构规则。项目的类型检查与构建前检查使用固定版本 `tsc-rs`，
TypeScript 7 仍保留给 Vite+ 等工具的对等依赖。dependency-cruiser 支持 TypeScript 7 后再删掉那段。

## 类型检查

[tsc-rs](https://github.com/pingdotgg/ts-rust) 是 TypeScript 编译器的 Rust 移植。根目录及各包的 `typecheck`、根构建前检查均调用
`tsc-rs -p tsconfig.json`，原有配置、检查顺序和失败退出行为不变，不启用 `--fast`。市场包也可单独运行 `pnpm --filter @katanaview/market typecheck`。

版本固定为 `0.7.0`，对应[上游 TypeScript 提交 fed0bf24149f](https://github.com/pingdotgg/ts-rust/blob/3644f3244d9a93082c69e6691e8b280a0ccc98d0/UPSTREAM.md)；
命令的 `--version` 显示 TypeScript 版本 `7.1.0-dev`，npm 包版本以锁文件为准。Windows、Linux 的原生编译器随平台可选依赖安装，不能省略 optional dependencies。
`allowBuilds.tsc-rs: false` 禁止仅用于优化 POSIX 启动器的安装脚本，保留跨平台 Node 启动器，不需要本机 Rust 工具链。
