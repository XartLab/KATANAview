# 环境

## 开发机工作流

开发机必须使用项目内的 Vite+。从仓库根目录运行下表命令。日常循环只跑受影响的检查，保留开发进程和测试进程。首次使用先按下节安装依赖。

| 场景 | 操作与判断 |
| --- | --- |
| 开机、切工作树、升级后 | `pnpm install --frozen-lockfile`，再用 `pnpm dev:tools` 和 `pnpm exec vp --version` 核对项目实际使用的版本、核心和插件。锁文件变更后重启开发进程。 |
| 开发工作台 | 先确认本机行情服务是否在运行。已有服务直接 `pnpm dev:loop`，没有则另开终端 `pnpm dev:service`。工作台和白板共享整包开发服务器，Vitest UI 监听工作区、搜索、行情和交易组件。最小复现、调试逐模块转换用 `pnpm dev:modules`。 |
| 改一处 | 用 `pnpm dev:related src/panels/kit/lazy-body.ts` 运行直接关联的 Vitest 测试。跨模块用 `pnpm dev:changed origin/main`。配置或公共入口变化可能命中全仓。单独查格式、规则用 `pnpm exec vp check 路径`，只对本次编辑文件使用 `--fix`。 |
| 检查与缓存 | `pnpm dev:plan` 先看任务图和失效原因，`pnpm dev:verify` 并行做工作台单测、类型和 lint。用 `pnpm exec vp run --last-details` 追踪缓存输入。怀疑误命中时用 `pnpm exec vp run --no-cache workbench:verify`。保持本地缓存，不上传源码或账户数据。 |
| 首屏、切换卡顿 | 在 PowerShell 选空闲端口运行 `pnpm dev:profile (Join-Path $env:TEMP katana-before) --port 5193`，打开同一个工作区，重复同一动作，终端按 p 再回车写出 CPU 记录。改完换成 katana-after 复测。若需要服务数据，端口需在本机服务允许的来源内。浏览器 Performance 分别看首次内容绘制、点击到下一布局绘制、行情和报告就绪。对比同一账户和布局，记录冷启动与热切换，切换至少三轮取中位数，沿用 #3100 的对照方法。 |
| 热更新退化 | `pnpm dev:debug` 查依赖预构建、转换和刷新边界。改一处 CSS 后核对页面没有重载、活动标签和输入内容还在。 |
| 交付与库 | `pnpm dev:inspect` 生成带清单和源码映射的本地分析构建，检查 `dist/workbench-inspect/.vite/manifest.json` 的入口和动态导入。源码映射仅供本机排查。用 `pnpm dev:preview` 验生产行为。改图表库时 `pnpm --filter @katanaview/chart build` 走 vp pack。提交前按[测试约定](testing.md)跑门禁。 |

升级时查 [Vite+ 官方指南](https://viteplus.dev/guide/) 和 npm 的 latest。优先使用最新稳定版 Vite+ 对应的 core，保持目录别名与 overrides 一致，不额外装一份独立 Vite。同步核对 React 插件及 Tailwind 插件，在独立工作树验证双入口、热更新、任务缓存、测试和生产构建。仓库使用现有 Git 钩子，避免替换签名和提交检查。

## 需要

- Node.js 22.18+（22.x）、24.11+（24.x）或 26+，开发机优先用 Node 24 LTS。
- pnpm 12.29.0（`package.json` 的 `packageManager` 固定了版本）。
- 开发服务和本机门禁自动准备原生数据引擎。首次缓存未命中需要 Rust 1.94 以上及本平台编译工具，安装依赖时只复用已有产物。同仓不同工作树使用相同 Rust 输入时不重复编译。见[数据引擎](../../packages/data-engine/README.md)。
- 浏览器测试要 Chromium：`pnpm --filter @katanaview/chart exec playwright install chromium`（只装一次）。
- 浏览器里验证用 agent-browser（开发依赖，装依赖时就有）；它找本机的 Chrome，找不到时加 `--executable-path <chrome>`。见 [测试](testing.md#浏览器里验证用什么)。

## 命令

| 命令 | 做什么 |
|---|---|
| `pnpm install --frozen-lockfile` | 装依赖。 |
| `pnpm dev` | 默认用 Vite+ 整包模式起开发服务器（不带服务，没有任何数据源，面板显示空态）。token 来自依赖 `@katana-ui/tokens`，改 token 去 KatanaUI 仓库。 |
| `pnpm dev:loop` | 同时启动[工作台](http://127.0.0.1:5173/)、[设计白板](http://127.0.0.1:5173/design/account-board/)和 Vitest UI。前两者共用 5173，测试用 51204。标签聚焦或指针移入时只预取该工作区各格当前页签的代码，点击后才切换工作区。已有行情服务时沿用原连接，没有时在另一终端单独开 `pnpm dev:service`。两边如自定义了 `KATANA_SERVICE_HANDOFF`，使用同一路径。 |
| `pnpm dev:watch` | 已开前端时单独监听工作台测试。Vitest UI 查看失败用例、用时和模块依赖，使用终端本次打印的本机链接，勿将带令牌的链接贴到工单。 |
| `pnpm dev:verify` | 用 Vite+ 并行跑工作台范围的 Oxlint、应用类型检查和相关单测。用 `pnpm exec vp run --dry-run workbench:verify` 看缓存计划。推送、合并仍按[测试约定](testing.md)执行。 |
| `pnpm dev:debug` | 调试开发服务器，记录依赖优化、模块转换和热更新。排查整页刷新时先看是否有新增预构建依赖。 |
| `pnpm dev:preview` | 在 [4173](http://127.0.0.1:4173/) 预览打包结果。单独启动本机服务，数据保存在系统临时目录下的 `katana-workbench-preview/data`，与 5173 的账户和引擎隔离。入口、动态导入和资源清单在 `dist/workbench-preview/.vite/manifest.json`。改动后重跑此命令。 |
| `pnpm dev:bundle` | 用 Vite+ 的实验性整包开发模式同时加载工作台和白板，`dev:loop` 也使用这份配置。调试其他 HTML 页面或要逐模块查看源码时用 `pnpm dev:modules`。 |
| `KATANAUI_DIR=../KatanaUI pnpm dev` | 联调组件：开发服务器把 `@katana-ui/*` 直接解析到本机 KatanaUI 克隆的源码（包 exports 的 `source` 条件），在 KatanaUI 改组件存盘即热更新，不用合并、打标签、`bump:katanaui` 再重装。那份克隆先 `pnpm install`。只影响开发服务器；打包、CI、e2e 照旧用 `package.json` 里锁的标签，改完的组件照常回 KatanaUI 走 PR、按批打标签（scripts/katanaui-source-plugin.ts）。 |
| `pnpm dev:all` | 一起起开发服务器和本机服务（开发入口，服务带模拟行情源，前端唯一的行情来源），日志加来源前缀；任何一个退出就把另一个也停掉。浏览器里验证真实页面就用它。服务默认给 `KATANA_OKX=live`：连接窗里的 OKX 才有 `/connections` 可存（不然一保存就 404）；只要模拟行情就 `KATANA_OKX= pnpm dev:all`，离线看假 OKX 用 `KATANA_OKX=fake`。 |
| `pnpm dev:live` | 常驻的开发入口：同 `pnpm dev:all`，另外每 15 秒拉一次远端 main，有新提交就快进过去，浏览器不用关。只动界面与图表的交给热更新；动了本机服务用到的包（service、market、execution、ledger、alerts）只重启服务；动了依赖或开发入口就 `pnpm install` 后两边重启，页面自己重新载入。工作区有没提交的改动、或本地有不在 main 上的提交时不跟，只记一行日志，所以给「一直开着看最新 main」的那份检出用。`DEV_LIVE_REMOTE`（默认 `origin`）、`DEV_LIVE_BRANCH`（默认 `main`）、`DEV_LIVE_INTERVAL`（秒）可改。 |
| `pnpm dev:service` | 独立起本机服务，开发服务器里的界面连它；`pnpm desktop:*` 是桌面外壳的命令，见[桌面外壳与本机服务](desktop.md)。 |
| `KATANA_BINANCE_PERP_BANNED_UNTIL` | 在开发服务重启前，若已收到币安 U 本位 HTTP 418，可传入交易所返回的解封时间（Unix 毫秒）。到期前暂停该市场的 REST 请求，现货照常加载。仅用于真实币安公开行情。 |
| `pnpm lint:structure` | 结构检查：ls-lint 查命名、`scripts/check-components.mjs` 查组件文件、dependency-cruiser 查依赖方向。 |
| `pnpm lint:docs` | 文档链接检查：全部 Markdown 的相对链接与标题锚点都要指得到。 |
| `pnpm lint:dead` | 死代码检查（knip）：没人用的文件、导出、依赖都报错；入口与例外写在 `knip.json`。 |
| `pnpm lint:license` | 许可证检查：每个 package.json 的 `license` 是 AGPL-3.0-only，每个包有跟根目录相同的 LICENSE，每个源码文件开头有 SPDX 头；缺头的文件用 `node scripts/check-license.mjs --fix` 补上。 |
| `pnpm lint:browser-practice` | 浏览器测试写法检查（`scripts/check-browser-practice.mjs`，规则照搬自 design-pipeline 的 browser-practice lint）：静态扫 `e2e/` 与 `packages/chart/e2e/` 里的固定等待（`waitForTimeout`）、一次性读值放进 `expect`（不重试）、按结构位置定位（`:nth-child`、`xpath=`），以及截图基线断言。已有的按「文件 × 规则」记个数在 `scripts/browser-practice-known.json`，只许减不许增：新写的不许有；改好了旧的跑 `node scripts/check-browser-practice.mjs --update` 把记录降下来一起提交。确需保留时同一行或上一行写 `// browser-practice-allow <规则 id>: <理由>`。`pnpm test` 与 `pnpm test:quick` 都跑。 |
| `pnpm lint:packs` | 打包检查：chart、market 各自构建，`pnpm pack` 出 tarball，对它跑 `publint --strict` 与 `attw --profile esm-only`；`pnpm test` 的最后一步。单个包用 `pnpm --filter <包> pack:check`。规范见[包规范](packages.md)。 |
| `pnpm test` | 先跑格式与代码检查（`vp check`）、结构检查、文档链接检查、死代码检查与许可证检查，再跑应用、图表、市场包的单测，最后是 chart、market 的打包检查（`pnpm lint:packs`）。 |
| `pnpm exec vp check --fix` | 按 `vite.config.ts` 的 `fmt` 格式化，能自动修的代码检查提示一并修掉。 |
| `pnpm typecheck` | 应用与各包的类型检查，用 tsrs（TypeScript 7 类型检查器的 Rust 实现，oxc-project/tsrs）跑：本机全量约 3 秒，tsc 约 12 秒，报错逐条一致（2026-11-14 实测，#532）。 |
| `pnpm typecheck:tsc` | 同样的范围用官方 tsc 跑，tsrs 报得可疑时拿它对照。`pnpm typecheck:tsrs` 是 CI 影子步骤还在用的旧名字，内容同 `pnpm typecheck`。 |
| `pnpm test:e2e` | 浏览器测试：图表的，加上面板的画布像素断言（`e2e/`）。 |
| `pnpm build` | 同步设计 token、类型检查、构建应用。 |
| `pnpm bump:katanaui <标签或提交号>` | 把依赖的 KatanaUI 升到指定版本：改根 `package.json` 的两条依赖、`pnpm-workspace.yaml` 的 `allowBuilds` 键、`pnpm-lock.yaml` 的提交号与 integrity（#2234）。KatanaUI 按批打标签，优先给标签；分支名不收。先试 `pnpm install --lockfile-only`；代理挡了 codeload 取不到压缩包时退回本地算：对 KatanaUI 的克隆（`--katanaui <路径>`，默认找 `$KATANAUI_DIR`、`../KatanaUI`，都没有就浅克隆到临时目录）跑 `git archive | gzip -n` 取 sha512，并且先拿锁文件里现有的提交复算，对不上就停；两个提交之间 KatanaUI 的依赖变了也停（改用正常的 `pnpm install`）。`--local` 跳过 pnpm 直接本地算。升完用 `pnpm install --frozen-lockfile` 核对。 |

浏览器测试不比截图：画在画布上的东西读像素断言（做法见 [测试 · 面板的浏览器测试](testing.md#面板的浏览器测试)），在哪台机器上跑结果都一样。

## Git 钩子（DCO 自动签名）

`post-checkout` 在切到形如 `agent/123-…`、`codex/123-…` 的票号分支时，通过 `gh api` 只读原票，直接打印适用决定与反例。离线、没有票号或分离 HEAD 也有开工提示，见[领域指引](../agents/domain.md)。

`pre-commit` 从暂存区读取业务源码，检查目录归属和可静态判定的 ADR，支持部分暂存。需要本工作树安装依赖。快检与全量结构检查独立检查工作树。

`pnpm install` 的 `prepare` 会把 `core.hooksPath` 指到仓库里的 `.githooks`（`scripts/install-git-hooks.mjs`；已经指到别处的不覆盖，只提示）。里面的 `prepare-commit-msg` 在提交说明没有 `Signed-off-by:` 时按 `git commit -s` 的办法补一行，不用每次记得 `-s`，CI 的 DCO 检查（`scripts/ci/check-dco.mjs`）就不会因为漏签变红。已有签名、说明为空时不动。没装上（没跑过 `pnpm install`）时手动跑 `node scripts/install-git-hooks.mjs`。

## 网络代理

OKX 与 Binance 的 REST 和 WebSocket 共用一个全局代理设置（#1609），在应用里「设置 › 网络」改：跟随系统（默认）、不用代理、自定义（HTTP / SOCKS5，可带用户名密码）。
优先级：设置 > 环境变量（`HTTPS_PROXY` 或 `https_proxy`，`NO_PROXY` 或 `no_proxy` 可按目标主机绕过）> 直连。「不用代理」连环境变量也不看；`NO_PROXY` 只管环境变量那一路。
「跟随系统」在桌面版读 Electron 的系统代理，在浏览器 + 开发服务里没有系统代理可读，退到环境变量。改设置后正在跑的 OKX 连接自动重连，不用重启服务。
设置存在数据目录的 `network/proxy.json`，用户名密码存在保险库（名字 `network-proxy`），不回给界面。开发服务（`pnpm dev:all`）没有数据目录，设置只在内存里，重启后恢复默认。
代理地址由运行环境提供，不写入仓库。开发服务的模拟盘密钥只保存在内存中，服务重启后需重新配置。

浏览器测试里设置页的「测试」连 `KATANA_NETWORK_PROBE_URL`（只有开发服务认，`playwright.config.ts` 设成本机应答的地址），不连外网。

## 工具链

开发、构建、单测走 [Vite+](https://viteplus.dev)（`vp`，#188）：一个依赖里打包了 Vite、Vitest、Oxlint、Oxfmt。脚本照旧用
`pnpm dev` / `pnpm build` / `pnpm test`，里面调的是 `vp dev` / `vp build` / `vp test`；单测从 `vite-plus/test` 引 `describe`、`expect`、`vi`，
配置从 `vite-plus` 引 `defineConfig`。`pnpm exec vp preview` 看打包产物，服务起着时它也能找到本机服务（交接中间件在预览服务器里也有，产物里没有，见 [本机服务](../architecture/local-service.md)）；要看行情用 `pnpm dev:all`。`pnpm exec vp toolchain` 看各工具的版本。

版本钉在 `pnpm-workspace.yaml` 的 `catalog`（`vite` 换成 Vite+ 自带的 `@voidzero-dev/vite-plus-core`，插件的 vite 对等依赖也指向它）。
`packages/chart` 要能单独成仓库，它的 `package.json` 里写明版本，升级时一起改。升级照 Vite+ 的做法：改了版本后跑
`pnpm exec vp migrate`，它只对齐工具链的版本。

## 依赖与安装脚本

pnpm 默认（11 起）不跑依赖的安装脚本，要在 `pnpm-workspace.yaml` 的 `allowBuilds` 里逐个表态。`agent-browser` 设为 `false`：
原生二进制随包发布，安装脚本只补执行位，包装脚本 `bin/agent-browser.js` 运行时自己会补。加新依赖遇到 `ERR_PNPM_IGNORED_BUILDS`
时照此处理，写明理由。

dependency-cruiser 用 TypeScript 的编译器接口分出 `import type`，TypeScript 7 没有这套接口；`pnpm-workspace.yaml` 的
`packageExtensions` 只给它配一份 TypeScript 6，项目自己的 `tsc` 仍是 7（#281）。dependency-cruiser 支持 TypeScript 7 后删掉那段。

## 品种徽标（自托管）

表格、自选、品种详情里的品种圆标走 KatanaUI 的 `@katana-ui/logos`：加密币的图随包带（web3icons）；股票的徽标是商标，不进仓库，
要自己下到 `public/logos/`（已在 `.gitignore` 里）：

```
pnpm logos:sync --list market.csv
```

`market.csv` 的表头是 `symbol,venue,name,domain`（`venue` 写 ISO MIC，如 `XSHG`、`XSHE`、`BJSE`）。默认只用免费来源（公司官网的图标、Wikidata），
要接 Logo.dev 这类带 key 的服务加 `--config`，写法见 `node_modules/@katana-ui/logos/README.md`。目录里有 `manifest.json` 应用才去读它；
没下过或取不到的品种画名称首字的字母圆标。不用别的平台的私有 CDN（如 TradingView 的徽标文件）。
