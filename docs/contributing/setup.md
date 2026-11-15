# 环境

## 需要

- Node.js 22.13 或更高（LTS）。
- bun 1.4.4（`package.json` 的 `packageManager` 固定了版本）。
- 浏览器测试要 Chromium：`pnpm --filter @katanaview/chart exec playwright install chromium`（只装一次）。
- 浏览器里验证用 agent-browser（开发依赖，装依赖时就有）；它找本机的 Chrome，找不到时加 `--executable-path <chrome>`。见 [测试](testing.md#浏览器里验证用什么)。

## 命令

| 命令 | 做什么 |
|---|---|
| `bun install --frozen-lockfile` | 装依赖。 |
| `bun run dev` | 同步设计 token，起开发服务器（不带服务，没有任何数据源，面板显示空态）。 |
| `bun run dev:all` | 一起起开发服务器和本机服务（开发入口，服务带模拟行情源，前端唯一的行情来源），日志加来源前缀；任何一个退出就把另一个也停掉。浏览器里验证真实页面就用它。 |
| `bun run dev:service` | 独立起本机服务，开发服务器里的界面连它；`pnpm desktop:*` 是桌面外壳的命令，见[桌面外壳与本机服务](desktop.md)。 |
| `bun run lint:structure` | 结构检查：ls-lint 查命名、`scripts/check-components.mjs` 查组件文件、dependency-cruiser 查依赖方向。 |
| `bun run lint:docs` | 文档链接检查：全部 Markdown 的相对链接与标题锚点都要指得到。 |
| `bun run lint:dead` | 死代码检查（knip）：没人用的文件、导出、依赖都报错；入口与例外写在 `knip.json`。 |
| `bun run lint:license` | 许可证检查：每个 package.json 的 `license` 是 AGPL-3.0-only，每个包有跟根目录相同的 LICENSE，每个源码文件开头有 SPDX 头；缺头的文件用 `node scripts/check-license.mjs --fix` 补上。 |
| `bun run lint:packs` | 打包检查：chart、market 各自构建，`pnpm pack` 出 tarball，对它跑 `publint --strict` 与 `attw --profile esm-only`；`bun run test` 的最后一步。单个包用 `pnpm --filter <包> pack:check`。规范见[包规范](packages.md)。 |
| `bun run test` | 先跑格式与代码检查（`vp check`）、结构检查、文档链接检查、死代码检查与许可证检查，再跑应用、图表、市场包的单测，最后是 chart、market 的打包检查（`bun run lint:packs`）。 |
| `bun x vp check --fix` | 按 `vite.config.ts` 的 `fmt` 格式化，能自动修的代码检查提示一并修掉。 |
| `bun run typecheck` | 应用与图表的类型检查。 |
| `bun run typecheck:tsrs` | 同样的类型检查换 tsrs（Rust 实现）跑，CI 里当不拦合并的影子检查（#532）；只有 Linux 与 Apple 芯片 macOS 的版本，Windows 与 Intel Mac 跑不了。 |
| `bun run test:e2e` | 浏览器测试：图表的，加上面板的画布像素断言（`e2e/`）。 |
| `bun run build` | 同步设计 token、类型检查、构建应用。 |

浏览器测试不比截图：画在画布上的东西读像素断言（做法见 [测试 · 面板的浏览器测试](testing.md#面板的浏览器测试)），在哪台机器上跑结果都一样。

## 网络代理

OKX 与 Binance 的 REST 和 WebSocket 共用一个全局代理设置（#1609），在应用里「设置 › 网络」改：跟随系统（默认）、不用代理、自定义（HTTP / SOCKS5，可带用户名密码）。
优先级：设置 > 环境变量（`HTTPS_PROXY` 或 `https_proxy`，`NO_PROXY` 或 `no_proxy` 可按目标主机绕过）> 直连。「不用代理」连环境变量也不看；`NO_PROXY` 只管环境变量那一路。
「跟随系统」在桌面版读 Electron 的系统代理，在浏览器 + 开发服务里没有系统代理可读，退到环境变量。改设置后正在跑的 OKX 连接自动重连，不用重启服务。
设置存在数据目录的 `network/proxy.json`，用户名密码存在保险库（名字 `network-proxy`），不回给界面。开发服务（`bun run dev:all`）没有数据目录，设置只在内存里，重启后恢复默认。
代理地址由运行环境提供，不写入仓库。开发服务的模拟盘密钥只保存在内存中，服务重启后需重新配置。

浏览器测试里设置页的「测试」连 `KATANA_NETWORK_PROBE_URL`（只有开发服务认，`playwright.config.ts` 设成本机应答的地址），不连外网。

## 工具链

开发、构建、单测走 [Vite+](https://viteplus.dev)（`vp`，#188）：一个依赖里打包了 Vite、Vitest、Oxlint、Oxfmt。脚本照旧用
`bun run dev` / `bun run build` / `bun run test`，里面调的是 `vp dev` / `vp build` / `vp test`；单测从 `vite-plus/test` 引 `describe`、`expect`、`vi`，
配置从 `vite-plus` 引 `defineConfig`。`bun x vp preview` 看打包产物，服务起着时它也能找到本机服务（交接中间件在预览服务器里也有，产物里没有，见 [本机服务](../architecture/local-service.md)）；要看行情用 `bun run dev:all`。`bun x vp toolchain` 看各工具的版本。

版本钉在 `package.json` 的 `workspaces.catalog`（`vite` 换成 Vite+ 自带的 `@voidzero-dev/vite-plus-core`，插件的 vite 对等依赖也指向它）。
`packages/chart` 要能单独成仓库，它的 `package.json` 里写明版本，升级时一起改。升级照 Vite+ 的做法：改了版本后跑
`bun x vp migrate`，它只对齐工具链的版本。

## 依赖与安装脚本

bun 默认不跑依赖的安装脚本，要在 `package.json` 的 `trustedDependencies` 里逐个表态。`agent-browser` 不列入：
原生二进制随包发布，安装脚本只补执行位，包装脚本 `bin/agent-browser.js` 运行时自己会补。加新依赖遇到 `bun pm untrusted` 列出被拦的安装脚本时
照此处理，写明理由。

dependency-cruiser 用 TypeScript 的编译器接口分出 `import type`，TypeScript 7 没有这套接口；`package.json` 的
`packageExtensions` 只给它配一份 TypeScript 6，项目自己的 `tsc` 仍是 7（#281）。dependency-cruiser 支持 TypeScript 7 后删掉那段。
