# 包规范

这份规范管 `packages/` 下的包怎么写 `package.json`、怎么出构建产物、怎么检查、哪些发布到 npm。依据是对几个成熟的
TypeScript pnpm monorepo 的调研（2026-10-17 读，出处与提交号见末尾 [调研记录](#调研记录)），没有抄任何项目的代码。
规则后面方括号里的标记（如 `[TT]`）指向调研记录里的出处。

范围：这里只定**规范**。落地分三步，对应 [#373](https://github.com/XartLab/KATANAview/issues/373) 的第 2 项（许可证）、
第 3 项（包规范化）、第 4 项（版本与发布工作流）；本页里写了「第 N 项做」的，就是留给那一项的。

## 结论一览

| 问题 | 决定 | 依据 |
|---|---|---|
| 哪些包发布 | `@katanaview/chart`、`@katanaview/market` 发布；`@katanaview/service`、`@katanaview/desktop` 与根应用保持 `private` | [TT] [VT] [LW] |
| 构建工具 | Vite+ 自带的 `vp pack`（底下是 tsdown），不另选工具 | [VP] [TT] [TQ] |
| 产物形态 | 只出 ESM（`.js` + 同名 `.d.ts`），不出 CJS；依赖不打进包里 | [TT] [ND] [XP] |
| 仓库里怎么解析 | 工作区里 `exports` 仍指向 `src/*.ts`，发布时由 `publishConfig.exports` 换成 `dist`（`vp pack` 的 `exports.devExports: true` 生成） | [VP] [PN] [XP] |
| 包里放什么 | `dist`、去掉测试的 `src`、README、CHANGELOG、LICENSE、NOTICE | [TQ] [LW] [NP] |
| 打包检查 | `publint --strict` 加 `attw --profile esm-only`，对 `pnpm pack` 出来的 tarball 跑，进 `pnpm test` 与 CI | [TQ] [TT] [PL] [AT] |
| 版本与发布 | Changesets；CI 里用 npm 可信发布（OIDC），自动带 provenance；第 4 项做 | [TT] [SK] [CS] [VT] [PN] |
| 源码头 | 每个源文件一行 `SPDX-License-Identifier: AGPL-3.0-only`（用户 2026-10-17 定），脚本批量加并进门禁（`pnpm lint:license`，第 2 项已落地） | [NC] [GF] [TT] |
| chart 的对外主页 | KatanaViewChart（用户 2026-10-17 定）；源头与开发仍在 Console，单向同步过去，规则见[图表包与 KatanaViewChart](#图表包与-katanaviewchart) | [XP] |

## 哪些包发布

判据：**别人会 `import` 它**，并且接口值得对外承诺的才发布；应用、壳、本机服务不发布，用安装包或源码发行。

| 包 | 发布 | 理由 |
|---|---|---|
| `@katanaview/chart` | 是 | 图表引擎，设计上就是给别人用的库（见图表的[决策记录 0008](../../packages/chart/docs/architecture/adr/0008-source-in-console-split-with-history.md)）。 |
| `@katanaview/market` | 是 | 品种身份、目录、搜索、周期聚合和只给开发测试的模拟市场；依赖 chart，所以 chart 得先发布。`./sim` 随包发布，文档里写明只给开发与测试。 |
| `@katanaview/alerts` | 否，`private` | 价格告警的纯核心（格式、编解码、增删改校验、判定），前端与本机服务共用（决策记录 0041）；接口随判定搬进服务而变，没有外部使用者。 |
| `@katanaview/attention` | 否，`private` | 注意力路由的纯核心（事件推不推、用哪条渠道的打分，每小时打断预算的对偶调节，处理概率的计数），前端与本机服务共用（决策记录 0057）；接口随第 2 步接进服务而变，没有外部使用者。 |
| `@katanaview/ledger` | 否，`private` | 交易台账的纯核心，前端与本机服务共用（决策记录 0029）；接口还在随网关搬进服务而变，没有外部使用者。 |
| `@katanaview/execution` | 否，`private` | 执行网关、交易锁、风控的纯核心，前端与本机服务共用（决策记录 0029）；理由同上。 |
| `@katanaview/domain-primitives` | 否，`private` | 领域原语、品牌化金额/数量类型与二进制 ABI 契约（决策记录 0029），最底层零依赖纯核心包。 |
| `@katanaview/script` | 否，`private` | AssemblyScript → WASM 指标与策略脚本运行时（决策记录 0036），浏览器与本机服务 Worker 共用。 |
| `@katanaview/pine-wasm` | 否，`private` | Pine Script v6 引擎的 Rust/WASM 封装（`GPL-3.0-only`，#2151），独立许可证隔离，不并入 AGPL 核心包。 |
| `@katanaview/volume-field` | 否，`private` | 成交量场（#2819）：我们自己的 Rust 库 katana-volume-field（MIT）的源码快照、编好的 WebAssembly 与加载器，只给应用的画图 Worker 用；整包 MIT。 |
| `@katanaview/book-wasm` | 否，`private` | 零依赖 Rust/WASM L2 盘口与 128×256 热力图瓦片核（见 [Rust 与 GPU 开发指南](./rust-and-gpu.md)），供画图/订单流 Worker 使用。 |
| `@katanaview/orderflow-wasm` | 否，`private` | 零依赖 Rust/WASM 订单流聚合、足迹与 GPU 实例打包核（见 [Rust 与 GPU 开发指南](./rust-and-gpu.md)）。 |
| `@katanaview/data-engine` | 否，`private` | 本机历史数据层（决策记录 0061）：Rust 写的本地湖与计算，编成 Node 原生模块，只给本机服务用；产物是平台相关的二进制，不是给别人 `import` 的库。 |
| `@katanaview/replay-engine` | 否，`private` | `i128` 定点数回放撮合核与 NAPI-RS 原生绑定（见 [Rust 与 GPU 开发指南](./rust-and-gpu.md)），只给本机服务用。 |
| `@katana/widget-sdk` | 否，`private`（待独立发布） | 跨源 iframe 代码部件 SDK（`MIT`，决策记录 0053），不依赖任何 AGPL 工作区包。 |
| `@katanaview/service` | 否，`private` | 本机服务，只听 127.0.0.1，协议还在变；用户拿到的是桌面安装包，不是 npm 包。要做成独立命令行工具时再单独立项。 |
| `@katanaview/desktop` | 否，`private` | Electron 壳，产物是安装包（electron-builder），发在 GitHub Releases，不是库。 |
| `katana-console`（根） | 否，`private` | 应用本体。 |

成熟项目的做法一致：Vite 的 `playground`、TanStack 的 `examples`、Changesets 的应用都是 `private`，只有被别人依赖的包发布 [VT] [TT] [CS]。
Changesets 对 `private` 包默认不改版本、不打 tag，需要时用 `privatePackages` 打开 [CS]。

发布前提：npm 上的 `@katanaview` 作用域（组织）要先建好，名字要在 npm 上占住。2026-10-17 查 registry，
`@katanaview/chart`、`@katanaview/market`、`@katanaview/service`、`@katanaview/desktop` 都还没人用（404）。这一步只有用户能做。

## package.json 字段

发布的包必须有下表的字段；`private` 的包只要求 `name`、`version`、`private`、`description`、`license`、`type`。

| 字段 | 要求 | 出处 |
|---|---|---|
| `name` | `@katanaview/<包名>` | [TT] |
| `version` | 语义化版本。1.0 之前接口还会变；第一个发布的版本是 `0.1.0`，用 `latest` 标签发 | [SK] [TT] |
| `description` | 一句话，英文（会显示在 npm 页面上） | [VT] [TT] |
| `keywords` | 5～10 个，小写 | [VT] [TT] [LW] |
| `license` | SPDX 表达式：`AGPL-3.0-only`。publint 的 `USE_LICENSE` 查这个 | [VT] [PL] |
| `author` | `KATANAview contributors` | [LW] |
| `repository` | market：`{ "type": "git", "url": "git+https://github.com/XartLab/KATANAview.git", "directory": "packages/market" }`，`directory` 必须写，否则 npm 页面上的「Repository」链接指到仓库根。chart：`{ "type": "git", "url": "git+https://github.com/XartLab/KatanaViewChart.git" }`（KatanaViewChart 里 chart 就在仓库根，没有 `directory`） | [TT] [VT] [SK] [LW] |
| `homepage` | market：`…/KatanaConsole/tree/main/packages/market#readme`；chart：`https://github.com/XartLab/KatanaViewChart#readme` | [VT] [TT] |
| `bugs` | market：`{ "url": "https://github.com/XartLab/KATANAview/issues" }`；chart：`{ "url": "https://github.com/XartLab/KatanaViewChart/issues" }` | [VT] [LW] |
| `type` | `module`（publint 的 `USE_TYPE`） | [PL] [TT] |
| `exports` | 见下节。必须有，必须带 `"./package.json"` | [TT] [VT] [ND] |
| `sideEffects` | `false`，前提是任何模块在被导入时都不做注册、不改全局；有例外就列文件。chart、market 已核对：源码里没有顶层调用、注册、改全局或样式引入，所以都写了 `false`；以后加了有副作用的模块要改这一项 | [TT] [TQ] [PL] |
| `files` | 白名单，见下节 | [NP] [PL] |
| `engines` | `{ "node": ">=22.13" }`，跟 [环境](setup.md) 里的最低 Node 版本一致。浏览器库也写，因为 `market` 在 Node 里跑（本机服务），而且 CI、测试都在 Node 22 上 | [VT] [SK] [TT] |
| `publishConfig` | `access: "public"`（作用域包第一次发布默认私有）；`exports` 覆盖见下节。provenance 不写在这里，见「版本与发布」 | [LW] [PN] |
| `dependencies` / `peerDependencies` | 见「依赖声明」 | [TT] [CS] |
| `scripts` | 至少 `typecheck`、`test`；`pack:check` 跑 publint 与 attw（chart、market 已有，脚本在 `packages/chart/scripts/check-pack.mjs`） | [TQ] |

不写：`main`、`module`、`types` 这些老字段。`exports` 在 Node ≥ 12.7 起可靠，我们的最低 Node 是 22；publint 对只有 `main`
没有 `exports` 的包还会提示 `HAS_ESM_MAIN_BUT_NO_EXPORTS` [PL]。Vite、TanStack 的新包也都只写 `exports`（TanStack Table 核心另外保留 `types`）[VT] [TT]。

## 构建产物与 `exports`

**工具。** 用 `vp pack`。Vite+ 1.1.0 自带 tsdown 0.23.0（`vp toolchain` 实测），`vp pack` 就是 tsdown 的入口，
TanStack Table / Query 发布用的也是 tsdown [TT] [TQ]，所以不再选别的工具。2026-10-17 在 `packages/chart` 实测：
TypeScript 7 下 `vp pack --dts` 能出 `.js` 和 `.d.ts`（tsdown 会警告「TypeScript 7.0 没有稳定 API」，产物是对的，
publint 与 attw 都过，见 [XP]）。tsdown 随 Vite+ 升级，TypeScript 7 的警告消失之前，每次升 Vite+ 或 TypeScript 都要重跑一遍 `pack:check`。

**形态。** 只出 ESM。理由：Node 22.12 起 `require()` 能直接加载没有顶层 await 的 ESM，不再需要 CJS 双份 [ND]；Vite 也只出 ESM；
TanStack Table 9 的核心同样只出 ESM [VT] [TT]。不出 CJS 就不会有「双包危害」，也省掉 attw 里 CJS 一列的告警，检查时用 `--profile esm-only`。

- 入口：每个对外的子路径一个入口，入口名等于子路径名（`index`、`gpu`、`datafeed`），不用源码目录结构当导出名。
- 依赖不打进包：`dependencies` 与 `peerDependencies` 保持外部（tsdown 默认如此）[XP]。
- 不压缩（`minify: false`）。使用者的打包器会压缩；不压缩的产物也方便按 AGPL 看源码。
- 文件扩展名固定 `.js` / `.d.ts`（tsdown 的 `fixedExtension: false`），因为包是 `"type": "module"` [TT] [TQ]。
- 先不出 sourcemap（TanStack Table 同样不出）；包里带了 `src`，需要时再开 [TT]。
- 类型：`.d.ts` 由 `vp pack --dts` 出，跟 `.js` 同名同目录；字符串形式的 `exports` 值 TypeScript 会找同名 `.d.ts`，
  attw 在 `bundler` 与 `node16 (from ESM)` 两种解析下都绿 [XP]。需要显式写 `types` 条件时，`types` 必须排第一 [ND] [PL]。

**仓库里怎么解析（工作区）。** 应用、本机服务、桌面外壳、测试、dependency-cruiser 现在都直接读包的 `src/*.ts`，改一行立刻生效，不需要先构建。
这一点要保住。成熟项目有两种做法：

| 做法 | 谁在用 | 取舍 |
|---|---|---|
| A. `exports` 里加一个自定义条件指向源码（`@tanstack/custom-condition`、`@zod/source`、`@grafana-app/source`），消费方在 `tsconfig.customConditions` 与 Vite 的 `resolve.conditions` 里打开它 | TanStack Query、Zod、Grafana [TQ] [ZD] [GF] | `exports` 一份就够；但每个读源码的工具（tsc、Vite、Vitest、Node、dependency-cruiser、桌面构建）都要各配一遍条件，漏一个就悄悄读到 `dist` 或报找不到 |
| B. `exports` 平时指向 `src`，`publishConfig.exports` 写发布时的 `dist`，`pnpm pack` / `pnpm publish` 打包时替换 | pnpm 的文档功能 [PN]；tsdown 内建（`exports.devExports: true`，「所有条件指向源码，并把 `dist` 的 exports 写进 `publishConfig`」）[VP] | 仓库里零配置，改动最小；发布物与仓库里的 `package.json` 不同，所以**必须**对打好的 tarball 跑检查（我们本来就要跑）；要用 pnpm 打包与发布（Changesets 在 pnpm 工作区里就是调 `pnpm pack` / `pnpm publish`）[CS] |

**选 B。** 原因：现有工具链一个都不用改，tsdown 自己就支持，改动面最小；风险（发布物与仓库不同）靠对 tarball 做检查兜住。
2026-10-17 实测：`devExports: true` 生成的 `publishConfig.exports` 经 `pnpm pack` 写进了 tarball 的 `package.json`，
publint `--strict` 报「All good!」，attw 在 esm-only 下全绿 [XP]。

不同意时备选是 A，用 `@katanaview/source` 一个条件名；A 的代价是上面说的几处配置。

## 包里放什么

`files` 用白名单：

```json
"files": ["dist", "src", "!src/**/*.test.ts", "!src/**/*.test.tsx", "CHANGELOG.md", "LICENSE", "NOTICE", "README.md"]
```

- `dist`：产物。
- `src`（去掉测试）：让 tarball 自带源码，使用者在编辑器里能跳到源码；同时这些包是 AGPL，包里带着源码，
  「随目标代码提供对应源码」（AGPL-3.0 第 6 条）就不依赖外部链接是否一直有效。TanStack Query、lightweight-charts 的工具包都带 `src` [TQ] [LW]。
  这不是法律意见；代价是包体变大，实测 chart 的 tarball 约 400 KB（92 个文件）[XP]。
- 不带：测试、`docs/`（文档在仓库里）、`e2e/`、`bench/`、配置文件。
- `LICENSE`、`NOTICE`：npm 只收包目录里的真实文件，不收仓库根的，符号链接也会被丢掉，所以每个发布的包目录里放一份真实文件；
  lightweight-charts 的插件包用 `prepack` 脚本复制 [NP] [LW]。我们做法：放真实副本，`pnpm lint:license` 检查副本与根 `LICENSE` 逐字节相同。
- `README.md`、`CHANGELOG.md`：每个发布的包都有，写给用这个包的人（英文）。README 至少有：这是什么、装、最小用例、许可证与署名要求、链接到文档。

检查包里到底有什么：`pnpm pack --dry-run`（PR 里要贴出来）。

## 依赖声明

- **运行时依赖写区间（`^`），不写死。** 库的 `dependencies` 写死会让使用者的项目装出多份同一个依赖；
  TanStack、Changesets 的包都用区间 [TT] [CS]。确切版本由 `pnpm-lock.yaml` 锁。
  这是对「依赖版本写死」的一处例外（已写进 [AGENTS.md](../../AGENTS.md) 的风格一节），只适用于**发布的包的运行时依赖**；开发依赖、应用依赖、本机服务与桌面壳仍写死。
- **大而且使用者自己会装的，放 `peerDependencies`。** `three` 只有 chart 的 `./gpu` 入口用，主入口不用（构建产物实测 `dist/index.js`
  只依赖 `@ixjb94/indicators`），所以写成可选对等依赖：`peerDependencies.three` 加 `peerDependenciesMeta.three.optional: true`，
  避免使用者的项目里出现两份 three。React 之类的框架依赖若以后出现，也放对等依赖 [TT]。
- 发布的包之间用 `workspace:^`（打包时变成 `^<版本>`，不把使用者锁在确切版本；market 对 chart 的依赖已是 `workspace:^`）；
  `pnpm pack` / `pnpm publish` 会把它换成真实版本号，所以**必须用 pnpm 打包**，不能用 `npm pack`
  （attw 的 `--pack` 只会调 npm，因此检查时先 `pnpm pack` 再把 tarball 交给 attw）[AT] [PL]。

## 门禁

加两个开发依赖，**版本写死**（2026-10-17 在 npm registry 查的发布时间）：

| 包 | 版本 | 发布时间 | 用途 |
|---|---|---|---|
| `publint` | 0.3.25 | 2026-10-01 | 查 `package.json` 与打出来的文件对不对：`exports` 指向的文件在不在包里、`types` 顺序、`files`、`license` 等 [PL] |
| `@arethetypeswrong/cli` | 0.18.5 | 2026-07-09 | 查类型在各种解析方式（`bundler`、`node16`）下能不能找到 [AT] |

为什么不用 `vp pack --publint --attw`：这两个选项需要项目里装有 `publint` 和 `@arethetypeswrong/core`，没装就报
`Failed to import module "publint"`（实测）；而且它检查的是构建目录，不是 `pnpm pack` 之后的 tarball，看不到 `files` 和 `publishConfig` 的效果 [VP] [XP]。
独立命令行对 tarball 跑，跟 TanStack Query 的 `publint --strict && attw --pack` 同一思路 [TQ]。

做法：每个发布的包有 `pack:check` 脚本（`pnpm lint:packs` 依次跑 chart 和 market，是 `pnpm test` 的最后一步）：先 `vp pack`，再 `pnpm pack` 到临时目录，
然后 `publint --strict <tarball>` 和 `attw <tarball> --profile esm-only`。根 `pnpm test` 调用各包的 `pack:check`，CI 的门禁任务一并跑。

- `--strict`：publint 的警告当错误 [PL]。
- `--profile esm-only`：不要求 CJS 解析通过；`node10` 解析也不要求（这个解析方式不认 `exports`，我们不支持）[AT]。
- 不用 `.attw.json`、`.publintrc` 一类豁免文件；确实要忽略某条规则，在脚本里写明规则名和原因。

## 版本与发布

第 4 项做，这里只写规范。

- **工具：Changesets**（`@changesets/cli`、`@changesets/changelog-github`）。TanStack、SvelteKit、Changesets 自己都用它；Vite 用自己写的发布脚本，
  lightweight-charts 的插件包用脚本手动发布；Changesets 在 pnpm 工作区里会调 `pnpm pack` / `pnpm publish`，跟 `publishConfig` 配合 [TT] [SK] [CS] [VT] [LW]。
  版本（2026-10-17 查）：`@changesets/cli` 3.0.3（2026-09-14）、`@changesets/changelog-github` 1.0.1（2026-09-04）。
- **配置要点：** `access: "public"`、`baseBranch: "main"`、`updateInternalDependencies: "patch"`、两个发布的包各自独立版本（不 `fixed`），
  `ignore` 列出 `@katanaview/service`、`@katanaview/desktop`、`@katanaview/alerts`、`@katanaview/attention`、`@katanaview/ledger`、`@katanaview/execution`；`privatePackages` 的取舍留到第 4 项（应用本体版本和桌面安装包要不要也走 Changesets）[TT] [SK] [CS]。
- **发给 npm 的方式：** GitHub Actions 里用 npm 可信发布（OIDC，`id-token: write`），不存 npm token；可信发布会自动给公开仓库的公开包带 provenance，
  所以不在 `package.json` 里写。npm 要 ≥ 11.5.2 才支持可信发布（Vite 的工作流里注明）。TanStack 另外在 `.npmrc` 里写 `provenance=true`；
  pnpm 的 `provenance` 设置写在 `pnpm-workspace.yaml`，我们的 pnpm 是 11.20.0，pnpm.io 文档是最新版，第 4 项落地时要在 11.20.0 上验证 [VT] [SK] [CS] [TT] [PN]。
- **发布工作流的安全做法**（照 Vite、SvelteKit、Changesets 的工作流）：发布任务单独成 job，权限最小（`contents: write`、`id-token: write`），
  `persist-credentials: false`，发布时不开 pnpm 缓存（防缓存投毒），限定 `github.repository` 防止 fork 里跑，发布前跑完整测试（TanStack）[VT] [SK] [CS] [TT]。
- **CHANGELOG：** 已改由 changie 从片段生成（2026-10-22，见 [工作流程 · CHANGELOG](workflow.md#changelog)），Keep a Changelog 格式不变；Changesets 只剩版本号与发布，第 4 项再定要不要用。
- **应用本体的版本与 CHANGELOG 规则**：第 4 项写。

## 许可证与源码头

- 整仓 AGPL-3.0-only（用户已定，第 2 项已落地）：根目录 `LICENSE`、`NOTICE`，每个包 `license` 字段；发布的包带自己的 `LICENSE` / `NOTICE`（见上）。
- **例外：组件库 `@katana-ui/react`、`@katana-ui/tokens` 是 MIT**（用户 2026-11-14 定，#1876），源头在独立仓库 XartLab/KatanaUI（KatanaUI#2），本仓库按 git 提交号依赖，不再带源码。
  - 本仓库自己（根目录、`src/`、`packages/*`）：AGPL-3.0-only，`LICENSE` 与根目录逐字节相同。
  - 行情与统计组件用 KatanaUI 0.8.0 的公开入口 `@katana-ui/react/quotes`。依赖检查只认该入口的 `lib/quotes/index.js` 与类型声明，不允许直接引用内部组件文件。
  - 方向只许 AGPL 的用 MIT 的：KatanaUI 不依赖应用与任何 `@katanaview/*` 包（它自己仓库里管）；应用只从包的出口引入它（`ui-only-via-entry`）。MIT 的包里不许搬进 GPL / AGPL 第三方代码，也不许搬 Commons Clause 或商业许可的代码（rare-ui 是 MIT 加 Commons Clause，kobra 是商业的，只参照、不搬代码）。
  - `scripts/check-license.mjs` 的 `PACKAGE_LICENSES` 按包名定许可证（`ui` 是历史条目，目录已搬走）；包外写了 MIT 头就红；`node scripts/check-license.mjs --fix` 补缺的头，并把写错的改过来（别的分支带进来的新文件头写错了，合并后跑一次它）。
- SPDX 标识 `AGPL-3.0-only` 只表达许可证本身，表达不了 NOTICE 里的第 7(b) 条附加条款（署名要求），所以署名要求靠随包的 `NOTICE` 传达，README 里写明。
- **源码头：** 调研结果是两派。TanStack、Vite、SvelteKit、Grafana（AGPL 根）的源码文件没有许可证头，只靠仓库根与包里的 LICENSE；
  Nextcloud 的 AGPL 库（nextcloud-vue）每个源文件有 SPDX 头，并用 REUSE 检查；lightweight-charts 只在打出来的包里放一行 `@license` 注释 [TT] [VT] [SK] [GF] [NC] [LW]。
  GNU 的 AGPL 文本自己建议把声明放在每个源文件开头，但这是建议，不是要求（文末「How to Apply These Terms to Your New Programs」一节）[GNU]。
  **用户 2026-10-17 定：加。** 每个源文件一行 `// SPDX-License-Identifier: AGPL-3.0-only`（样式文件用 `/* … */`，HTML 用 `<!-- … -->`，Python 与 shell 脚本用 `# …`），构建产物开头保留一行 `/*! SPDX-License-Identifier: AGPL-3.0-only */`；
  不写版权人和年份（`KATANAview contributors` 没有信息量，年份每年要改）；不引入 REUSE 的 Python 工具，用 `scripts/` 里的一个检查脚本进 `pnpm test`，新文件没头就失败。
  理由：chart 会被带历史拆到别的仓库（见 [决策记录 0008](../../packages/chart/docs/architecture/adr/0008-source-in-console-split-with-history.md)），
  文件离开仓库之后头还在。批量加头的提交单独一个；仓库用 squash 合并，合并后把合并提交的哈希写进 `.git-blame-ignore-revs`。

## 图表包与 KatanaViewChart

用户 2026-10-17 定：**KatanaViewChart 保留，作为图表包的对外主页**；开发仍在 Console 这个 monorepo 里，从 Console 单向同步过去。

**现状**（2026-10-17 用 `gh api` 读 `XartLab/KatanaViewChart`，并与 Console 对照 [XP]）：

- 仓库私有，`main` 最新提交 `7ed5772`（2026-10-09，对应 Console 的 #192，Console 上是 `5b1709b`）。`main` 的目录树与 `5b1709b:packages/chart` **逐字节相同**（树哈希 `ea2488d`），
  也是 Console 本地 `chart-split` 分支的头：它就是 `git subtree split --prefix=packages/chart` 的结果，没有人在上面直接提交过，0 个 PR、0 个 issue。
- 之后 Console 的 `packages/chart` 又有 31 个提交（98 个文件）没同步过去。
- 仓库里已有对外的东西：CI（`pnpm install --no-frozen-lockfile` 后跑检查，因为锁文件在 Console 根目录）、bug / feature 的 issue 模板、`CONTRIBUTING.md`（安全问题走 KatanaViewChart 的 security advisories，写明源头在 Console）。
- 图表包自己的 `AGENTS.md` 写的是「每件事先在 Console 开 issue」。

**规则：**

| 事 | 谁说了算 / 怎么做 |
|---|---|
| 真源 | Console 的 `packages/chart`。开发、评审、门禁、截图基线、版本号、CHANGELOG 都在 Console |
| KatanaViewChart 的 `main` | 只接受 Console 的 `git subtree split` 的**快进**推送（命令见[图表工作流程](../../packages/chart/docs/contributing/workflow.md)）；不在上面直接提交，不点 PR 的合并按钮，不强推。出现非快进（有人直接改过）就停下，按[决策记录 0008](../../packages/chart/docs/architecture/adr/0008-source-in-console-split-with-history.md)的 rejoin 方式合回 Console，再推 |
| 何时同步 | ① chart 每次发布**之前**必须先同步，发布的版本标签打在 KatanaViewChart 的同步提交上。② 平时：Console 的 `main` 上 `packages/chart` 有变化后同步（第 4 项做成工作流，由 `main` 的推送触发）；在那之前手动同步。现在落后的 31 个提交什么时候推，由第 4 项定（推送是对另一个仓库的写操作，要用户点头） |
| 外部贡献 | PR 开在 KatanaViewChart，但**不在那里合并**。维护者评审通过后，在 Console 里带着作者信息（`git am --directory=packages/chart`，或手工提交加 `Co-authored-by`）走一个 Console PR；同步回去后在原 PR 里贴同步提交的链接并关闭。贡献者协议（DCO 或 CLA）要不要、怎么要，开源前另议 |
| issue | 使用者的问题开在 KatanaViewChart（模板已有）。维护者要动手时在 Console 开一个 issue，正文写明来源链接；Console 的 PR 不写跨仓库的 `Closes`（合并到 Console 时 KatanaViewChart 里什么都没变）。同步之后，在 KatanaViewChart 的 issue 里评论同步提交并手动关闭 |
| 安全问题 | KatanaViewChart 的 security advisories（`CONTRIBUTING.md` 已写）。Console 根目录的 `SECURITY.md` 也要指到这里或各自说明，第 5 项（社区文件）统一 |
| npm 页面 | chart 的 `repository` / `homepage` / `bugs` 指向 KatanaViewChart；market 指向 Console |
| 发布工作流放哪 | **待第 4 项核实，有一个风险。** npm 的可信发布在网页上绑定的是「哪个仓库的哪个工作流」，provenance 记录的也是跑工作流的仓库；据我所知 npm 要求包的 `repository` 与它一致，不一致会拒绝发布。这一点我没能在本机读到的资料里核实（npm 的官方文档站连不上），所以第 4 项动手前先用一个测试包验证。如果成立，chart 的发布工作流就得放在 KatanaViewChart（同步后由版本标签触发，只做 `pnpm publish`；版本号与 CHANGELOG 仍在 Console 用 Changesets 生成并随同步过去），market 在 Console 发布，且 market 依赖的 chart 版本要先发出去 |

## 新增或修改一个包时

1. 对着「package.json 字段」一节过一遍字段。
2. 要发布的包：本页的 `files`、`exports`、`publishConfig`、`pack:check`；`private` 的包写 `private: true` 并在上面的表里写理由。
3. 改了 `exports`、`files`、构建配置：跑 `pnpm --filter <包> pack:check`，把 `pnpm pack --dry-run` 的内容贴在 PR 里。
4. 用户能感觉到的改动记进包的 CHANGELOG（英文，写法见 [AGENTS.md](../../AGENTS.md) 的 CHANGELOG 一节）。

## 调研记录

读取日期都是 2026-10-17。「提交」是读取时默认分支的最新提交。网络受限，只能读 GitHub 与 npm registry，所以官方文档读的是文档所在仓库的源文件。

| 标记 | 项目 | 提交 | 读了什么，得到什么 |
|---|---|---|---|
| [TT] | [TanStack/table](https://github.com/TanStack/table) | `95c4768` | `packages/table-core/package.json`：`license`、`repository.directory`、`homepage`、`keywords`、`type: module`、`exports` 指 `dist/*.js`、`sideEffects: false`、`engines`、`files: ["dist", "skills"]`；`tsdown.config.ts`：ESM、`unbundle`、`dts`、`fixedExtension: false`、`exports: true`、`publint: { strict: true }`；`.changeset/config.json`、`.github/workflows/release.yml`（`changesets/action`、`id-token: write`）、`.npmrc`（`provenance=true`）；源码文件没有许可证头；`LICENSE` 只在仓库根 |
| [TQ] | [TanStack/query](https://github.com/TanStack/query) | `a636462` | `packages/query-core/package.json`：`exports` 里的 `@tanstack/custom-condition` 指向 `src`；`files: ["build", "src", "!src/__tests__"]`；`test:build` 脚本是 `publint --strict && attw --pack`；各包 `vite.config.ts` 的 `resolve.conditions`、根 `tsconfig.json` 的 `customConditions` |
| [VT] | [vitejs/vite](https://github.com/vitejs/vite) | `df7503c` | `packages/vite/package.json`（`engines`、`bugs`、`homepage`、`repository.directory`、`funding`、`files`）；包内带 `LICENSE.md`；`.github/workflows/publish.yml`（发布 job 单独、`environment: Release`、`id-token: write`、npm ≥ 11.5.2 可信发布、发布前关掉安装脚本）；`CONTRIBUTING.md` 的 Release 一节（用发布 PR 驱动，不用 Changesets） |
| [LW] | [tradingview/lightweight-charts](https://github.com/tradingview/lightweight-charts) | `9db7ce7` | 根 `package.json`（`private`，发布前由脚本去掉 `private` / `devDependencies` / `scripts`；`exports` 带 `development` / `production` 条件，`types` 在前；`files: ["dist/**"]`）；Apache-2.0 加 `NOTICE`；`rollup.config.js` 在产物开头放 `@license` 注释；`packages/lwc-toolkit/package.json`（`publishConfig.access`、`files` 含 `src`）；`BUILDING.md`（`prepack` 复制根 LICENSE，因为 npm 丢符号链接；手动发布清单；`plugins:validate` 检查包契约） |
| [CS] | [changesets/changesets](https://github.com/changesets/changesets) | `e2ee472` | `.changeset/config.json`；`docs/config-file-options.md` 与 `docs/versioning-apps.md`（`privatePackages`）；`.github/workflows/publish.yml`（`environment: npm`、`id-token: write` 可信发布）；`packages/cli/src/commands/publish/getPublishTool.ts`（pnpm 工作区调 `pnpm publish`）；`packages/cli/package.json`（依赖用 `^` 区间） |
| [SK] | [sveltejs/kit](https://github.com/sveltejs/kit) | `dd2d975` | `.changeset/config.json`（独立版本、`ignore` 非发布包）、`.github/workflows/release.yml`（`id-token: write` 用于 provenance、发布不开缓存、`persist-credentials: false`、限定仓库）、`packages/kit/package.json`（`exports` 里 `types` 在前、`engines`） |
| [ZD] | [colinhacks/zod](https://github.com/colinhacks/zod) | `680d19f` | `packages/zod/package.json`：`exports` 里 `@zod/source` 指向 `src`，`types` / `import` / `require` 指向产物 |
| [GF] | [grafana/grafana](https://github.com/grafana/grafana) | `3392442` | 根 `LICENSE` 是 AGPL-3.0；`packages/grafana-data/package.json`：`@grafana-app/source` 条件、`sideEffects: false`、`files`；抽样的源码文件没有许可证头；AGPL-3.0 全文（含第 6、7、13 条与「How to Apply」）读自它的 `LICENSE`，gnu.org 这台机器连不上 |
| [NC] | [nextcloud-libraries/nextcloud-vue](https://github.com/nextcloud-libraries/nextcloud-vue) | `a2af056` | AGPL-3.0-or-later 的 TypeScript 库：源文件开头 `SPDX-FileCopyrightText` 加 `SPDX-License-Identifier`；`REUSE.toml`、`LICENSES/`、`.github/workflows/reuse.yml`（`fsfe/reuse-action`）；`package.json` 的 `files` 含 `LICENSE` |
| [PL] | [bluwy/publint](https://github.com/bluwy/publint) | `b994a03` | `site/src/pages/rules.md`（`USE_LICENSE`、`USE_TYPE`、`USE_FILES`、`USE_ENGINES_NODE`、`USE_SIDE_EFFECTS`、`FILE_NOT_PUBLISHED`、`EXPORTS_TYPES_SHOULD_BE_FIRST` 等规则）；`site/src/pages/docs/cli.md`（`--strict`、`--pack <pm>`、可以直接对 tarball 跑） |
| [AT] | [arethetypeswrong](https://github.com/arethetypeswrong/arethetypeswrong.github.io) | `ee85fca` | `packages/cli/README.md`：检查的问题类型、`--profile`（`strict` / `node16` / `esm-only`）、`--pack` 只支持 npm，用 pnpm 要先 `pnpm pack` 再传 tarball |
| [PN] | [pnpm/pnpm.io](https://github.com/pnpm/pnpm.io) | `e5b39ba` | `docs/package_json.md` 的 `publishConfig`（可覆盖 `exports`、`main`、`types` 等，打包时替换）；`docs/cli/publish.md`（`--provenance`、可信发布自动带 provenance） |
| [ND] | [nodejs/node](https://github.com/nodejs/node) | `269cab6` | `doc/api/packages.md`（条件导出、`types` 条件「应该总放第一」、自定义条件）；`doc/api/modules.md`（`require(esm)` 在 22.12 / 20.19 起不再需要标志） |
| [NP] | [npm/cli](https://github.com/npm/cli) | `ae98c62` | `docs/lib/content/configuring-npm/package-json.md`（`files` 的规则、永远包含的文件、`publishConfig`）、`workspaces/config/lib/definitions/definitions.js`（`provenance` 的定义） |
| [GNU] | AGPL-3.0 全文 | 见 [GF] | 第 6 条（非源码形式如何随源码提供）、第 7(b) 条（保留署名的附加条款）、第 13 条（网络交互）、「How to Apply These Terms」 |
| [VP] | Vite+ 1.1.0（本仓库） | | `vp pack --help`；`vp toolchain`（内置 tsdown 0.23.0）；tsdown 类型定义里的 `exports.devExports` 注释；`vp pack --publint` / `--attw` 需要另装 `publint` / `@arethetypeswrong/core` |
| [XP] | 本次实测 | | 读 `XartLab/KatanaViewChart`（`gh api`）与 Console 的 `git` 历史对照，结果在「图表包与 KatanaViewChart」一节。另外：在 `packages/chart` 临时加 `pack` 配置（改完已还原）：`vp pack` 出 `dist/index.js`、`gpu.js`、`datafeed.js` 和对应 `.d.ts`；`pnpm pack` 后 `npx publint@0.3.25 --strict` 报 All good，`npx @arethetypeswrong/cli@0.18.5 --profile esm-only` 全绿；tarball 92 个文件、约 400 KB。没把 `files` 改全时（只有 `exports` 指向 `dist`）publint 报三条 `exports[…] is ./dist/… but the file does not exist`，attw 报 `Resolution failed`，说明这两个检查确实会拦住这类错误 |

没采纳的做法：

- lightweight-charts 的「根包发布前用脚本删字段」和手动发布：它是单包仓库，我们是多包，Changesets 更合适 [LW]。
- Vite 的「发布 PR 加提交信息识别」：它自己写了一套脚本，对两个包的仓库太重 [VT]。
- 同时出 CJS 和 ESM（TanStack Query 的做法）：Query 要支持老环境；我们的最低 Node 是 22 [TQ] [ND]。
