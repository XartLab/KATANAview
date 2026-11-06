# 0046 — 数据体检命令：对真上游与本地仓库跑同一套契约，只读，装不下的记未核对

**状态：** 已采纳（命令名、样本清单的格式与位置、报告的表格形状由 #1627 实现者定，用户未逐条确认，可推翻） · **来源：** #1627（父规格 #1613 的采用的标准 8；契约 [0044](./0044-data-interface-standard-v1.md)，仓库 [0045](./0045-local-warehouse.md)）

## 背景

0044 的一致性套件只在测试里跑，对象是模拟行情。真上游会变（公开网页接口随时改）、会被地区封（币安回 451）、会出模拟市场里没有的数（OKX 现货的量、A 股指数的量大到双精度装不下）；
仓库里存的东西也会出问题（被杀留下的残尾、坏帧、缺口、把空应答记成已覆盖）。需要一条命令，随时对真上游与本地仓库跑同一套检查，出一份人和 CI 都读得了的报告。

## 决定

1. **命令：`pnpm data:check`**（`packages/service/src/data-check/cli.ts`）。放服务包里：它要用连接器、仓库与市场包的审计，三样都在服务这一层或之下。它不是服务的正式入口（`child.ts`、`index.ts`）的依赖，打包进外壳的服务里没有它；
   Node 直接跑 TypeScript，市场包里一部分代码引入不带扩展名，所以入口先登记开发入口用的解析钩子（`dev/ts-resolve.mjs`）再载入本体。
2. **一致性审计经新出口 `@katanaview/market/conformance` 给体检用。** 0044 当时没加这个出口（套件引测试框架，进出口要先定怎么发布）。现在把「去问源、检查记录」拆成不引测试框架的 `test-audit.ts`，
   `test-suite.ts` 只剩把它们注册成测试的外壳；出口只在 `package.json` 的 `exports`，`publishConfig.exports` 与 `files` 都不带它（`!src/conformance`），所以**不进发布的包**，只给本仓库的体检用。
   依赖规则 `package-uses-package-entry` 的白名单加上这一个出口。
3. **只读，仓库加显式只读打开。** `openWarehouse({ readOnly: true })`：不建目录、不写 `VERSION`、不清 `tmp/`、不拿 `.lock`、读到坏帧也不重写文件（可写的那份会丢坏帧重写）；目录不存在就是空仓库；布局版本不认识照样拒绝。
   所以服务开着、正在写的时候也能体检。「仓库往返」写的是系统临时目录里用完就删的另一个仓库。
4. **现有连接器到标准记录走一层只读的转换**（`feed-source.ts`），不改连接器：K 线用 `bars-standard.ts` 的 `barToOhlcv`（取法同仓库回补，抽成共用的 `fetchFeedBars`），品种目录换成 `definition`（同 `sim/standard.ts` 的写法，那份在模拟市场里，服务的正式依赖图不引）。
   取不到数据报 `DataSourceError('unavailable')`，不回空数组（0005）。
5. **三种结果，未核对不算命令出错。** `pass` / `fail` / `skip`：上游连不上、环境变量关了、仓库没取过这一段、目录不存在，都是 `skip` 并写原因，退出码 0；`--strict` 把 `skip` 也算失败，给要求「必须真连上」的 CI。
   来由：币安在不少网络上回 451，命令不能因此一直红；但要看得见、要能选择当它红。
6. **浮点噪声：契约放宽、往返不放宽。** `barToOhlcv` 默认要求无损（浮点数换成定点再换回来是同一个数），否则抛 `NotRepresentableError`，仓库因此存不下这样的 K 线。2026-11-06 对真上游的第一次体检发现这在真数据上很常见：
   OKX 现货的量（如 `9367048.821740005`，×1e9 超过 2^53）、A 股指数的量（如 `20423002700`）都装不下。如果体检也照样「装不下就未核对」，这些品种的契约就一项也核对不到。所以：
   - 契约检查用 `precision: 'nearest'`（`barToOhlcv` 新加的选项，默认仍是无损）：按十进制四舍五入到 1e-9 收下，取整了哪个字段、几根写进 `notes`；核对的是「数据本身符不符合标准」；
   - 「仓库往返」用无损：装不下就是未核对，写原因。这样报告同时说清两件事：数据过了契约，但仓库现在存不下它。
7. **跨源对比的允许差：默认逐位相等，每一项放宽必须带依据。** `TOLERANCES` 里每一项类型上必须有 `basis`，单测查它不是空话；现在一项也没有（两边同一层转换与无损编码，没有取整的来源）。
8. **样本清单是一个 JSON 文件**（`data-check/samples.json`，`--samples` 换），报告是终端里一张表加一份 JSON（`--json`，默认当前目录的 `data-check-report.json`）。取多少根、至少几根是配置，不是阈值；窗口终点用仓库的结算余量（`DEFAULT_SETTLE_MS`，依据在 0045）。
9. **CI 草稿不进仓库。** 工作流只由基础设施线程改（`AGENTS.md`），草稿写在 #1627 的 PR 正文里。

## 后果与取舍

- 体检里的源是转换层，不是连接器的原生接口，所以没有跑能力声明审计（`auditCapabilities`）；等连接器迁到新接口再接。
- 体检发现的是「现在的数据对不对」，它没法发现所有的错：OKX 现货 K 线的量取的是 `volCcy`（计价币 USDT）而不是 `vol`（基础币）——这个错 2026-11-06 靠人对着真接口返回才看出来，当前的不变量抓不到（K 线没有成交额，没法比「量 × 价」）。
  这是连接器的问题，不是体检的；记在 #1627 的 PR 里。
- `bars-standard.ts` 的无损要求让一批真实的 K 线存不进仓库（见第 6 条）；是否放宽（改成按 1e-9 取整存）是 0045 的决定，不在这一票。

## 怎么验

```
pnpm exec vp test run packages/service/src/data-check       # 三家假上游跑出确定的报告；故意坏的上游与仓库各有一个失败项
pnpm exec vp test run packages/service/src/warehouse        # 含显式只读打开
pnpm exec vp test run packages/market/src/bars-standard.test.ts packages/market/src/conformance
pnpm data:check                                             # 对真上游跑一遍（见 docs/contributing/data-check.md）
```
