// SPDX-License-Identifier: AGPL-3.0-only
// 包与目录之间的依赖规则（dependency-cruiser，`pnpm lint:structure`）。违反即门禁红。
// 依赖只往一个方向走：应用 → @katanaview/market → @katanaview/chart。图表包内部的分层规则在
// packages/chart/.dependency-cruiser.cjs（它要能单独成仓库）。
// 台账与执行网关的纯核心在 @katanaview/ledger 与 @katanaview/execution（决策记录 0029）：execution → ledger，两个包都不带 Node 与 DOM，
// 浏览器里的存储（IndexedDB、BroadcastChannel）和接数据源的回放来源留在应用里。
// 组件框架在 XartLab/KatanaUI 的 @katana-ui/react 与 @katana-ui/tokens（决策记录 0049，#2 起改为外部依赖）：应用 → 它们，只从包的出口引入（ui-only-via-entry）。
// 价格告警的纯核心（格式、编解码、增删改校验、判定）在 @katanaview/alerts（决策记录 0041）：跟台账包一样是最底下的一层，不带 Node 与 DOM。
// 注意力路由的纯核心（事件推不推、用哪条渠道的打分与打断预算）在 @katanaview/attention（决策记录 0057）：同样是最底下的一层，不带 Node 与 DOM。
// 脚本的运行时（编译成 WASM、按根运行）在 @katanaview/script（决策记录 0036、2026-11-15「脚本策略接口」）：也是最底下的一层，浏览器的脚本 Worker 与服务的 Worker 线程用同一份。
// 本机服务（@katanaview/service）与桌面外壳（@katanaview/desktop）在这条链之外（决策记录 0020）：它们跑在 Node / Electron 里，
// 前端（src 与图表、市场包）不引入它们，前端只经 src/connections 下的客户端用 HTTP 跟服务说话。
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment:
        '不许运行时的循环依赖（加载顺序会出错，也说明职责没分清）。只经过 import type 的环不算：类型在编译后就没了。',
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ['type-only'] } },
    },
    {
      name: 'chart-standalone',
      severity: 'error',
      comment: '图表包要能单独成仓库：不依赖应用，也不依赖市场包。',
      from: { path: '^packages/chart/' },
      to: { path: '^(src|packages/(market|alerts|attention|options|ledger|execution|ui))/' },
    },
    {
      name: 'market-not-app',
      severity: 'error',
      comment: '市场包不依赖应用。',
      from: { path: '^packages/market/' },
      to: { path: '^src/' },
    },
    {
      name: 'market-chart-types-only',
      severity: 'error',
      comment:
        '市场包只用图表包定义的接口类型（Bar、Datafeed，照 TradingView 的数据源适配器），不调用图表包的代码；只有两处例外，服务与图表用同一份：wire/order-tally.ts 转出单笔大小的算法，studies.ts 转出内置指标的计算（指标提醒由服务判断，#1991）。',
      from: { path: '^packages/market/src/' },
      to: {
        path: '^packages/chart/',
        pathNot: '^packages/chart/src/(data/order-tally|studies/index)\\.ts$',
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'market-wire-pure',
      severity: 'error',
      comment:
        '线上约定（packages/market/src/wire，前端与本机服务共用，#324）不带 Node 也不带 DOM：只依赖自己、品种的类型（instruments）、图表包的类型、zod 和 zod-to-json-schema（数据集参数转 JSON Schema）。' +
        'Node 内置模块（node:*）与市场包别的目录（模拟市场、目录、K 线合成）都不许引入，服务的 Node 入口和浏览器才能加载同一份。' +
        '（DOM / Node 的全局变量依赖规则看不见，由 scripts/market-wire-purity.test.ts 扫描。）测试文件与 test-support.ts 可以拿模拟市场当夹具。',
      from: { path: '^packages/market/src/wire/', pathNot: '\\.test\\.ts$|/test-support\\.ts$' },
      to: {
        path: '^packages/market/src/(?!wire/|instruments\\.ts$)',
      },
    },
    {
      name: 'no-wire-barrel',
      severity: 'error',
      comment:
        '仓库内不引线上约定的总出口 @katanaview/market/wire，只引子路径（@katanaview/market/wire/dataset、.../cn/pools……，与 packages/market/src/wire 下的文件路径一一对应）。' +
        '总出口是几十个 export *：引了它的文件算依赖 wire 下的每一个文件，改一个文件 `vitest related` 就挑出几乎所有单测，并行的 PR 也更容易冲突（#2233，信息隐藏：模块只露窄接口）。' +
        '总出口只给仓库外的使用方（发布到 npm 的 ./wire）。已有的引入用 `pnpm codemod:wire-subpaths` 改。' +
        '例外：src/connections/sources/dataset-names.test.ts 要遍历整个出口的名字找出全部内置数据集，用的是 import * ，新加的数据集不用登记就被它盖住。',
      from: {
        path: '^(src|packages/[^/]+/src|scripts|e2e)/',
        pathNot: '^packages/market/src/wire/index\\.ts$|^src/connections/sources/dataset-names\\.test\\.ts$',
      },
      to: { path: '^packages/market/src/wire/index\\.ts$' },
    },
    {
      name: 'no-market-barrel',
      severity: 'error',
      comment:
        '仓库内不引市场包的根出口 @katanaview/market，只引子路径（@katanaview/market/with-derivatives、.../rules、.../catalog……，与 packages/market/src 下的文件路径一一对应）。' +
        '根出口是一串 export *：引了它的文件算依赖市场包下的每一个文件（含经 with-derivatives 进来的 wire/crypto），改一个文件 `vitest related` 就挑出几百个单测，并行的 PR 也更容易冲突（#2248，信息隐藏：模块只露窄接口）。' +
        '根出口只给仓库外的使用方（发布到 npm 的 `.`）。已有的引入用 `pnpm codemod:market-subpaths` 改。',
      from: {
        path: '^(src|packages/[^/]+/src|scripts|e2e)/',
        pathNot: '^packages/market/src/index\\.ts$',
      },
      to: { path: '^packages/market/src/index\\.ts$' },
    },
    {
      name: 'market-wire-no-node-builtins',
      severity: 'error',
      comment: '线上约定不引入 Node 内置模块（见 market-wire-pure）。',
      from: { path: '^packages/market/src/wire/', pathNot: '\\.test\\.ts$|/test-support\\.ts$' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'ledger-standalone',
      severity: 'error',
      comment:
        '台账包（packages/ledger，决策记录 0029）是最底下的一层：不依赖应用、图表包、市场包、执行包、本机服务与桌面外壳。前端、服务、执行包用它，它不知道他们。',
      from: { path: '^packages/ledger/' },
      to: { path: '^(src|packages/(chart|market|execution|service|desktop))/' },
    },
    {
      name: 'alerts-standalone',
      severity: 'error',
      comment:
        '告警包（packages/alerts，决策记录 0041）是最底下的一层：不依赖应用、图表包、市场包、台账包、执行包、本机服务与桌面外壳。前端与（将来的）服务用它，它不知道他们。',
      from: { path: '^packages/alerts/' },
      to: { path: '^(src|packages/(chart|market|ledger|execution|service|desktop))/' },
    },
    {
      name: 'options-standalone',
      severity: 'error',
      comment:
        '期权计算包（packages/options，#2448）是最底下的一层：不依赖应用、图表包、市场包、告警包、注意力包、台账包、执行包、本机服务与桌面外壳。前端与服务用它，它不知道他们。',
      from: { path: '^packages/options/' },
      to: { path: '^(src|packages/(chart|market|alerts|attention|ledger|execution|service|desktop))/' },
    },
    {
      name: 'attention-standalone',
      severity: 'error',
      comment:
        '注意力包（packages/attention，决策记录 0057）是最底下的一层：不依赖应用、图表包、市场包、告警包、台账包、执行包、本机服务与桌面外壳。前端与服务用它，它不知道他们。',
      from: { path: '^packages/attention/' },
      to: { path: '^(src|packages/(chart|market|alerts|ledger|execution|service|desktop))/' },
    },
    {
      name: 'widget-sdk-standalone',
      severity: 'error',
      comment:
        '部件 SDK（packages/widget-sdk，MIT，决策记录 0053）给外人用：不依赖应用与本仓库的任何别的包（MIT 的包不许依赖 AGPL 的包）。应用与浏览器测试夹具用它，它不知道他们。',
      from: { path: '^packages/widget-sdk/' },
      to: { path: '^(src|packages/(?!widget-sdk/))' },
    },
    {
      name: 'service-uses-widget-sdk-pure-only',
      severity: 'error',
      comment:
        '本机服务（packages/service）只用部件 SDK 里不碰 DOM 的几个文件：协议类型、清单 schema、沙箱页的 CSP 与 HTML（根出口 index 加它再导出的 protocol、manifest、page），不引宿主（host）与部件（client）两个子出口。清单写法只有 SDK 里这一份（决策记录 0053）。',
      from: { path: '^packages/service/' },
      to: {
        path: '^packages/widget-sdk/src/',
        pathNot: '^packages/widget-sdk/src/(index|protocol|manifest|page)\\.ts$',
      },
    },
    {
      name: 'ui-only-via-entry',
      severity: 'error',
      comment:
        '应用和别的包只从 @katana-ui/react 与 @katana-ui/tokens 的出口引入组件框架（各自 package.json 的 exports：react 是编译出的 lib/ 下的 index、quant/index、quant/format/index（0.5.0 起 ./quant/format 这个出口指到 lib/chart/format/index，#2470）、quotes/index（0.8.0 的公开行情入口，SymbolInfo 和 MetricCard 仅从此处导出，#2997）、blocks/index、cn/index（A 股件包，#2194 用）、lib/motion、tokens-json（.js 与 .d.ts）与 src/ui.css、src/tokens.css，tokens 是 src/tokens.css、tokens.json、motion.tokens.json），' +
        '不伸手进 primitives、theme 里拿内部文件（裸路径引 @katana-ui/react/src/... 之类），内部怎么分层是包自己的事（#2：组件库在 XartLab/KatanaUI，不在本仓库）。' +
        '浏览器测试台（e2e/harness）与脚本（scripts/）不在规则范围内（dependency-cruiser 只扫 src 与 packages）。',
      from: { path: '^(src|packages/)' },
      to: {
        path: '/node_modules/@katana-ui/(react|tokens)/',
        pathNot:
          '/node_modules/@katana-ui/react/(lib/(index|quant/index|quant/format/index|lib/chart/format/index|quotes/index|blocks/index|cn/index|lib/motion|tokens-json)\\.(d\\.ts|js)|src/(ui|tokens)\\.css)$|/node_modules/@katana-ui/tokens/src/(tokens\\.css|tokens\\.json|motion\\.tokens\\.json)$',
      },
    },
    {
      name: 'execution-standalone',
      severity: 'error',
      comment:
        '执行包（packages/execution，决策记录 0029）只依赖台账包：不依赖应用、图表包、本机服务与桌面外壳；市场包只许用线上约定（@katanaview/market/wire，不碰 Node 也不碰 DOM），别的目录（模拟市场、目录、K 线合成）不许引入。',
      from: { path: '^packages/execution/' },
      to: { path: '^(src|packages/(chart|service|desktop)|packages/market/src/(?!wire/))' },
    },
    {
      name: 'ledger-execution-no-node-builtins',
      severity: 'error',
      comment:
        '台账包与执行包不引入 Node 内置模块（node:*）：服务的 Node 进程和浏览器加载同一份代码，单测也不用起服务。测试文件可以（例：读文件做结构检查）。' +
        '（DOM / Node 的全局变量依赖规则看不见，由 scripts/execution-purity.test.ts 扫描。）',
      from: { path: '^packages/(ledger|execution)/src/', pathNot: '\\.test\\.ts$' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'script-standalone',
      severity: 'error',
      comment:
        '脚本运行时（packages/script）是最底下的一层：不依赖应用和任何别的 @katanaview 包。浏览器的脚本 Worker 与服务的 Worker 线程用它，它不知道他们。',
      from: { path: '^packages/script/' },
      to: { path: '^(src|packages/(?!script/))' },
    },
    {
      name: 'pine-wasm-standalone',
      severity: 'error',
      comment:
        'Pine 引擎包（packages/pine-wasm，GPL-3.0-only，决策记录见 #2151）：不依赖应用和任何别的 @katanaview 包；它的源码也不许拷到别的包里。应用（AGPL-3.0）引用它可以。',
      from: { path: '^packages/pine-wasm/' },
      to: { path: '^(src|packages/(?!pine-wasm/))' },
    },
    {
      name: 'volume-field-standalone',
      severity: 'error',
      comment:
        '成交量场包（packages/volume-field，MIT，#2819）：katana-volume-field 的 wasm 与加载器，不依赖应用和任何别的 @katanaview 包（MIT 的包不许依赖 AGPL 的代码）。应用引用它可以。',
      from: { path: '^packages/volume-field/' },
      to: { path: '^(src|packages/(?!volume-field/))' },
    },
    {
      name: 'data-engine-standalone',
      severity: 'error',
      comment:
        '本机历史数据层（packages/data-engine，#2499）：Rust 写的原生模块加一层 Node 入口，不依赖应用和任何别的 @katanaview 包；只有本机服务引用它（浏览器里不跑查询引擎）。',
      from: { path: '^packages/data-engine/' },
      to: { path: '^(src|packages/(?!data-engine/))' },
    },
    {
      name: 'data-engine-only-from-service',
      severity: 'error',
      comment: '本机历史数据层是 Node 原生模块，只许本机服务引用：前端与别的包（要能在浏览器里跑）不许碰它。',
      from: { path: '^(src|packages/(?!service/|data-engine/))' },
      to: { path: '^packages/data-engine/' },
    },
    {
      name: 'domain-primitives-standalone',
      severity: 'error',
      comment:
        '领域原语包（packages/domain-primitives，决策记录 0029）是最底层的零依赖纯类型与 ABI 契约包：不依赖应用或任何别的 @katanaview 包。',
      from: { path: '^packages/domain-primitives/' },
      to: { path: '^(src|packages/(?!domain-primitives/))' },
    },
    {
      name: 'domain-primitives-no-node-builtins',
      severity: 'error',
      comment: '领域原语包不引入 Node 内置模块（node:*）：浏览器、Worker 与服务加载同一份。测试文件可以。',
      from: { path: '^packages/domain-primitives/src/', pathNot: '\\.test\\.ts$' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'book-wasm-standalone',
      severity: 'error',
      comment:
        'L2 盘口与热力图瓦片 Rust/WASM 核（packages/book-wasm）是最底层计算包，不依赖应用或任何别的 @katanaview 包。',
      from: { path: '^packages/book-wasm/' },
      to: { path: '^(src|packages/(?!book-wasm/))' },
    },
    {
      name: 'orderflow-wasm-standalone',
      severity: 'error',
      comment:
        '订单流聚合与足迹 Rust/WASM 核（packages/orderflow-wasm）是最底层计算包，不依赖应用或任何别的 @katanaview 包。',
      from: { path: '^packages/orderflow-wasm/' },
      to: { path: '^(src|packages/(?!orderflow-wasm/))' },
    },
    {
      name: 'replay-engine-standalone',
      severity: 'error',
      comment:
        '定点数回放撮合引擎（packages/replay-engine）是 Rust NAPI-RS 原生包，不依赖应用或任何别的 @katanaview 包。',
      from: { path: '^packages/replay-engine/' },
      to: { path: '^(src|packages/(?!replay-engine/))' },
    },
    {
      name: 'replay-engine-only-from-service',
      severity: 'error',
      comment: '回放撮合引擎是 Node 原生模块，只许本机服务引用，浏览器与纯核心包不许碰它。',
      from: { path: '^(src|packages/(?!service/|replay-engine/))' },
      to: { path: '^packages/replay-engine/' },
    },
    {
      name: 'pine-engine-standalone',
      severity: 'error',
      comment:
        'Pine 原生/CUDA 回测引擎（packages/pine-engine，#3957）是 Rust NAPI-RS 原生包，不依赖应用或别的 TS 包。',
      from: { path: '^packages/pine-engine/' },
      to: { path: '^(src|packages/(?!pine-engine/))' },
    },
    {
      name: 'pine-engine-only-from-service',
      severity: 'error',
      comment: 'Pine 原生/CUDA 回测引擎是 Node 原生模块，只许本机服务引用，浏览器与纯核心包不许碰它。',
      from: { path: '^(src|packages/(?!service/|pine-engine/))' },
      to: { path: '^packages/pine-engine/' },
    },
    {
      name: 'packs-no-trading-internals',
      severity: 'error',
      comment:
        '扩展包装载层（packages/service/src/packs，决策记录 0052 第 8 条与 0056）不许引入执行网关、台账或密钥库，确保第三方扩展永远无法触达交易与密钥边界。',
      from: { path: '^packages/service/src/packs/' },
      to: { path: '^(packages/(execution|ledger)|packages/service/src/(trading|secrets))/' },
    },
    {
      name: 'script-no-node-builtins',
      severity: 'error',
      comment: '脚本运行时不引入 Node 内置模块（node:*）：浏览器与服务加载同一份。测试文件可以。',
      from: { path: '^packages/script/src/', pathNot: '\\.test\\.ts$' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'alerts-no-node-builtins',
      severity: 'error',
      comment:
        '告警包不引入 Node 内置模块（node:*）：浏览器与本机服务的 Node 进程加载同一份判定代码（决策记录 0041）。测试文件可以。' +
        '（DOM / Node 的全局变量依赖规则看不见，由 scripts/execution-purity.test.ts 扫描。）',
      from: { path: '^packages/alerts/src/', pathNot: '\\.test\\.ts$' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'options-no-node-builtins',
      severity: 'error',
      comment:
        '期权计算包不引入 Node 内置模块（node:*）：浏览器与本机服务的 Node 进程加载同一份公式（#2448）。测试文件可以。' +
        '（DOM / Node 的全局变量依赖规则看不见，由 scripts/execution-purity.test.ts 扫描。）',
      from: { path: '^packages/options/src/', pathNot: '\\.test\\.ts$' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'attention-no-node-builtins',
      severity: 'error',
      comment:
        '注意力包不引入 Node 内置模块（node:*）：浏览器与本机服务的 Node 进程加载同一份打分代码（决策记录 0057）。测试文件可以。' +
        '（DOM / Node 的全局变量依赖规则看不见，由 scripts/execution-purity.test.ts 扫描。）',
      from: { path: '^packages/attention/src/', pathNot: '\\.test\\.ts$' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'frontend-not-service',
      severity: 'error',
      comment:
        '本机服务与桌面外壳不进前端的依赖图（决策记录 0020）：前端（应用、图表包、市场包）不引入 packages/service 与 packages/desktop，只经 src/connections/service/local-service.ts 用 HTTP 跟服务说话，响应形状在那里自己校验。服务的代码带着 node:http 与 Electron，进了前端就进了浏览器的包。',
      from: { path: '^(src|packages/(chart|market|alerts|attention|options|ledger|execution))/' },
      to: { path: '^packages/(service|desktop)/' },
    },
    {
      name: 'frontend-not-execution',
      severity: 'error',
      comment:
        '网关、风控、场所只在服务里（决策记录 0029 第 5 节）：前端（应用、图表包、市场包）不引入 packages/execution，前端的依赖图里没有场所，下单只能发「意图」给服务。' +
        '这是「前端绕不过网关」的机器检查。唯一的例外是 @katanaview/execution/testing（test-port、test-host：测试用的回放来源与内存里的交易主机），只给测试文件用（no-test-data-in-product 管着产品代码不许引入它）。',
      from: { path: '^(src|packages/(chart|market))/' },
      to: { path: '^packages/execution/', pathNot: '^packages/execution/src/(test-port|test-host)\\.ts$' },
    },
    {
      name: 'service-standalone',
      severity: 'error',
      comment:
        '本机服务不依赖应用、图表包与桌面外壳；它用市场包时只经出口（线上约定走 @katanaview/market/wire，它不碰 Node 也不碰 DOM，服务的 Node 入口能直接加载；决策记录 0020）。外壳是拉起服务的一方，服务不知道外壳。',
      from: { path: '^packages/service/' },
      to: { path: '^(src|packages/(chart|desktop))/' },
    },
    {
      name: 'no-sim-in-product',
      severity: 'error',
      comment:
        '本机服务的正式入口（child.ts 与 index.ts，外壳打包进去的就是它们）依赖图里没有模拟市场，也没有 dev/（测试车道、手动时钟、模拟数据源）：正式构建里没有任何样本数据（决策记录 0009）。' +
        'dev/ 与模拟市场只有开发 / 测试入口（standalone.ts → dev/run.ts）和测试文件摸得到。打包产物 service.cjs 另有标记检查（packages/desktop/scripts/check-service-bundle.mjs）。',
      from: { path: '^packages/service/src/(child|index)\\.ts$' },
      to: { path: '^packages/service/src/dev/|^packages/market/src/sim/', reachable: true },
    },
    {
      name: 'service-dev-only-via-dev-entry',
      severity: 'error',
      comment:
        '服务包里 dev/ 之外的文件不引入 dev/（standalone.ts 的动态载入除外，它就是开发入口）；测试文件和测试共用的工具（test-support.ts）可以。',
      from: {
        path: '^packages/service/src/',
        pathNot: '^packages/service/src/dev/|/standalone\\.ts$|\\.test\\.ts$|/test-support\\.ts$',
      },
      to: { path: '^packages/service/src/dev/' },
    },
    {
      name: 'service-trading-only-via-ops',
      severity: 'error',
      comment:
        '服务里只有 trading/ops.ts 引入网关与风控（@katanaview/execution 的出口）：下单、改单、撤单只有这一个文件对网关说话，别处（连接、数据源、车道、外壳入口）最多拿网关的类型（import type）。' +
        '线路上没有任何可调用的场所对象，agent 角色的 op 也只能走 ops.ts 里查表执行的那一处（决策记录 0029 第 5 节）。测试文件可以引入（读限额种类这类常量）。',
      from: { path: '^packages/service/src/', pathNot: '^packages/service/src/trading/ops\\.ts$|\\.test\\.ts$' },
      to: { path: '^packages/execution/src/index\\.ts$', dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'service-sqlite-only-in-store',
      severity: 'error',
      comment:
        'node:sqlite 只有两个文件引入，各管各的库文件：trading/store.ts（交易库：打开、独占锁、事务、表结构，别处经 TradingStore 的接口读写，决策记录 0029 第 7 节）与 mcp/mailbox.ts（MCP 对话信箱，只存聊天文字，不碰交易库，决策记录 0060）。测试文件可以直接改库文件（模拟库坏了）。',
      from: {
        path: '^packages/service/src/',
        pathNot: '^packages/service/src/(trading/store|mcp/mailbox)\\.ts$|\\.test\\.ts$',
      },
      to: { dependencyTypes: ['core'], path: 'sqlite' },
    },
    {
      name: 'okx-api-behind-interface',
      severity: 'error',
      comment:
        'okx-api（第三方 SDK，#404）只在 packages/service/src/exchanges/okx/rest.ts 与 stream.ts（公开行情，免密钥）、exchanges/okx/account/rest.ts 与 stream.ts（账户只读，#405，密钥只在这两个文件里）和 exchanges/okx/trade/rest.ts（下单、撤单、改单，#407，OKX 的写接口只在这一个文件里）里引用，别处认我们自己的 OkxRest / OkxStream / OkxPrivateRest / OkxPrivateStream 接口：换库、换版本只动这五个文件，测试里也能换成假实现。' +
        '公开行情那两个文件调用的方法另有测试守着（exchanges/okx/no-secrets.test.ts：只许公开行情的方法，没有密钥、账户、下单）；账户那两个文件由 exchanges/okx/account/no-orders.test.ts 守着（只有读，没有任何下单、撤单、改单的调用）。',
      from: { pathNot: '^packages/service/src/exchanges/okx/((account/)?(rest|stream)|trade/rest)\\.ts$' },
      to: { path: 'node_modules/okx-api/' },
    },
    {
      name: 'desktop-standalone',
      severity: 'error',
      comment:
        '桌面外壳只经服务包的出口用服务（消息约定与解析），不依赖应用与前端的包：界面是打包进去的静态文件，不是代码依赖。',
      from: { path: '^packages/desktop/' },
      to: { path: '^(src|packages/(chart|market|alerts|attention|options|ledger|execution))/' },
    },
    {
      name: 'app-uses-package-entry',
      severity: 'error',
      comment:
        '应用只能从包的出口（@katanaview/chart、@katanaview/chart/gpu、@katanaview/market/<模块>（子路径，不是根出口，见 no-market-barrel）、@katanaview/market/wire/<模块>（子路径，不是总出口，见 no-wire-barrel）、@katanaview/market/sim、@katanaview/alerts、@katanaview/attention、@katanaview/ledger、@katanaview/ledger/testing、@katanaview/execution、@katanaview/execution/testing、@katanaview/script、@katanaview/script/engine）引入，不许伸手进包的内部文件。' +
        '（@katanaview/script/engine 带编译器，只有脚本 Worker 与测试用，见 app-script-compiler-in-worker-only。）',
      from: { path: '^src/' },
      to: {
        path: '^packages/[^/]+/src/(?!index\\.ts$)',
        pathNot:
          '^packages/(chart/src/gpu|market/src/(wire|sim)|widget-sdk/src/host)/index\\.ts$|^packages/market/src/wire/|^packages/market/src/[^/]+\\.ts$|^packages/ledger/src/test-data\\.ts$|^packages/execution/src/test-port\\.ts$|^packages/script/src/engine\\.ts$',
      },
    },
    {
      name: 'package-uses-package-entry',
      severity: 'error',
      comment: '包与包之间也只走出口。',
      from: { path: '^packages/([^/]+)/' },
      to: {
        path: '^packages/[^/]+/src/(?!index\\.ts$|gpu/index\\.ts$|wire/index\\.ts$|sim/index\\.ts$|conformance/index\\.ts$|studies/index\\.ts$|data/(datafeed|order-tally)\\.ts$)',
        // 市场包按模块的子路径（@katanaview/market/<模块>，src 下一层的文件）与 wire/<模块> 一样放行；根出口 index.ts 仍只给仓库外（no-market-barrel）。
        // 图表包的 ./studies 只出指标算法（纯函数，不碰画布）：市场包的 studies.ts 转给服务判定指标提醒（#1991）。
        // 市场包的 ./conformance（一致性审计，不引测试框架）只给服务包的体检命令用，不发布（决策记录 0046）。
        // 服务包除根出口外还有两个只含小东西的出口：access（token 生成，不带 ws）、protocol（外壳与服务之间的消息约定）。
        // 台账包与执行包各有一个只给测试用的出口（./testing）：样本成交（test-data.ts）、测试用的回放来源（test-port.ts）。
        // 执行包的 ./strategy 只出脚本策略的模拟成交（strategy-sim.ts：意图 → matchBar，不碰网关、场所与台账），服务的研究接口用（#1993）。
        // ./backtest 是一次回测从意图到报告（./strategy 的模拟成交加调仓抵差额、资金费、亏光停下、找平衡点，纯函数），服务的研究接口用（#1105）。
        // 执行包的 ./paper-defaults 只出模拟盘默认费率（paper-defaults.ts，纯常量）：服务的研究接口回测按它算 A 股费用，不另抄一份（#2170）。
        // 执行包的 ./judge-price 只出判强平用的价（judge-price.ts，不带场所和台账）：服务把行情喂给它，网关读它（#3260）。
        // 执行包的 ./venues 只出场所接口的类型（venues.ts，纯类型）：服务里的回放来源、场所间谍要按它实现；场所对象本身不出（execution-venues-only-via-gateway）。
        pathNot:
          '^packages/$1/|^packages/market/src/wire/|^packages/market/src/[^/]+\\.ts$|^packages/service/src/(access|protocol)\\.ts$|^packages/ledger/src/test-data\\.ts$|^packages/execution/src/(test-port|venues|strategy-sim|backtest-run|paper-defaults|judge-price)\\.ts$|^packages/script/src/engine\\.ts$',
      },
    },
    {
      name: 'app-gpu-in-paint-worker-only',
      severity: 'error',
      comment:
        'GPU 出口（three.js）只给画图 Worker 用：主线程的入口不许经任何一条引用链摸到它，主线程的包里才不带 three.js（决策记录 0006）。',
      from: { path: '^src/main\\.tsx$' },
      // 例外：足迹的 GPU 层（图表包决策记录 0016，#1944）及零 Three.js 原生 WebGPU 足迹管线（图表包决策记录 0018）。
      // footprint-layer / stage 由 render/footprint-gpu.ts 动态引入，首屏不带 three.js；
      // footprint-native / glyph-atlas / compute-engine / shaders/wgsl-sources 均不依赖 three.js。
      to: {
        path: '^packages/chart/src/gpu/',
        pathNot: [
          '^packages/chart/src/gpu/(footprint-layer|stage)\\.ts$',
          '^packages/chart/src/gpu/(footprint-native|glyph-atlas|compute-engine)\\.ts$',
          '^packages/chart/src/gpu/shaders/wgsl-sources\\.ts$',
        ],
        reachable: true,
      },
    },
    {
      name: 'app-script-compiler-in-worker-only',
      severity: 'error',
      comment:
        '指标脚本的编译器（AssemblyScript，约 15 MB）只给脚本 Worker 用：主线程的入口不许经任何一条引用链摸到它（决策记录 0036）。' +
        '摸到了，每次开页面都要先下载并求值编译器，页面首开慢几秒。',
      from: { path: '^src/main\\.tsx$' },
      to: { path: '^packages/script/src/engine\\.ts$', reachable: true },
    },
    // 应用内部分层，从下到上：styles（与 logging、time、hotkeys、i18n 并列最底层）→ ui、connections → analysis → panels（kit 在 chart 之下）→ workspace → agent → shell → router、main。
    // 只许往下依赖；测试文件可以跨层拿夹具。
    {
      name: 'app-styles-is-base',
      severity: 'error',
      comment: 'styles 是最底层：动效与设计令牌，不依赖应用里的其他目录。',
      from: { path: '^src/styles/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^src/(?!styles/)' },
    },
    {
      name: 'app-ui-is-base',
      severity: 'error',
      comment:
        'ui 是组件卡的实现，只依赖 styles 与最底层的 hotkeys（快捷键方块按平台显示键）；不知道面板、工作区、外壳。',
      from: { path: '^src/ui/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^src/(?!ui/|styles/|hotkeys/|time/|i18n/)' },
    },
    {
      name: 'app-hotkeys-is-base',
      severity: 'error',
      comment:
        'hotkeys（快捷键表：动作、默认键、作用范围，以及按键匹配与显示）是跟 styles、logging 并列的最底层：各层都能读它，它自己不依赖应用里的任何目录。',
      from: { path: '^src/hotkeys/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^src/(?!hotkeys/)' },
    },
    {
      name: 'app-plugins-is-base',
      severity: 'error',
      comment:
        'plugins（前端插件宿主：登记表、撤销、激活次序，决策记录 0056）是跟 styles、hotkeys 并列的最底层：面板、命令、菜单等各层往它上面登记，它自己不依赖应用里的任何目录，也就不知道扩展点里登记的是什么。',
      from: { path: '^src/plugins/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^src/(?!plugins/)' },
    },
    {
      name: 'app-time-is-base',
      severity: 'error',
      comment:
        'time（显示时区与唯一的时间格式化入口，决策记录 0023）是跟 styles、logging 并列的最底层：谁都能用它写时间，它自己只依赖图表包的时区换算（出口）、React，以及 i18n 里两个不碰 Lingui 的纯函数（intl-locale 取语言、names 取原文，#1536），不依赖应用里的其他目录。',
      from: { path: '^src/time/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^src/(?!time/|i18n/(intl-locale|names)\\.ts$)' },
    },
    {
      name: 'app-i18n-is-base',
      severity: 'error',
      comment:
        'i18n（界面语言：Lingui 的实例、文案目录、语言解析，决策记录 0034）是跟 styles、logging、time 并列的最底层：谁都能用它翻文案，它自己不依赖应用里的其他目录。',
      from: { path: '^src/i18n/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^src/(?!i18n/)' },
    },
    {
      name: 'app-logging-is-base',
      severity: 'error',
      comment:
        'logging（日志的写入接口与存放处，决策记录 0013）是跟 styles 并列的最底层：谁都能往里写，它自己只依赖同为最底层的 time（导出日志的时刻按显示时区写），不依赖应用里的其他目录。',
      from: { path: '^src/logging/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^src/(?!logging/|time/)' },
    },
    {
      name: 'app-connections-standalone',
      severity: 'error',
      comment: 'connections（数据源与品种目录）只依赖市场包与图表包的接口和最底层的 logging，不依赖应用里的其他目录。',
      from: { path: '^src/connections/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^src/(?!connections/|logging/|time/|i18n/)' },
    },
    {
      name: 'app-ledger-below-analysis',
      severity: 'error',
      comment:
        'ledger（台账在浏览器里的部分：IndexedDB 存储、BroadcastChannel 接线、CSV 导入导出，决策记录 0014）只依赖 logging 与包（台账的纯核心在 @katanaview/ledger，决策记录 0029）；面板、工作区、Agent、外壳用它，它不知道他们。适配器（OpenAlice 账户、交易所 API）将来放在 ledger 里用 connections 的客户端。',
      from: { path: '^src/ledger/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^src/(?!ledger/|connections/|logging/|time/|i18n/)' },
    },
    {
      name: 'no-test-data-in-product',
      severity: 'error',
      comment:
        '台账的样本成交（packages/ledger/src/test-data.ts）、回放场所的测试来源与内存里的交易主机（packages/execution/src/test-port.ts、test-host.ts）、模拟盘单测的共用环境（test-paper.ts）、前端执行相关单测的共用环境（src/execution/test-env.ts）、测试用的 Agent 连接（src/agent/test-agent.ts）与测试用的本机服务夹具（src/connections/service/test-service.ts，内存里的服务 + 模拟市场）只给测试用：产品代码不许引入，正式构建里没有任何样本账户或成交（决策记录 0005）。',
      // trade-test-env.ts 是图上交易几份单测共用的测试环境（服务一侧是内存里的交易主机，前端一侧是真的执行客户端，决策记录 0029），不是产品代码，只被 .test.ts 引入；loss-limits/risk-test-env.tsx 同理，给亏损限额与风险看板的单测用。
      // 服务包的 dev/（开发 / 测试入口：场所间谍 venue-spy.ts 包 test-port.ts 的间谍）和 trading/test-support.ts（协议测试的共用工具）是测试一侧的代码；
      // dev/ 本身进不了正式入口（no-sim-in-product）。
      from: {
        pathNot:
          '\\.(test|spec)\\.tsx?$|^packages/ledger/src/test-data\\.ts$|^packages/execution/src/(test-port|test-host|test-paper|testing/spot-venue)\\.ts$|^src/agent/test-agent\\.ts$|^src/connections/service/test-service\\.ts$|^src/execution/test-env\\.ts$|^src/panels/chart/trade/trade-test-env\\.ts$|^src/panels/loss-limits/risk-test-env\\.tsx$|^packages/service/src/dev/|^packages/service/src/trading/test-support\\.ts$',
      },
      to: {
        path: '^packages/ledger/src/test-data\\.ts$|^packages/execution/src/(test-port|test-host|test-paper|testing/spot-venue)\\.ts$|^src/agent/test-agent\\.ts$|^src/connections/service/test-service\\.ts$|^src/execution/test-env\\.ts$',
      },
    },
    {
      name: 'app-execution-below-analysis',
      severity: 'error',
      comment:
        'execution（前端这一侧：发命令给服务的执行客户端 client.ts、风控文案 risk.ts、回放账户的接线 replay-hints.ts，决策记录 0029）只依赖 connections、logging、i18n 与包；面板、工作区、Agent、外壳用它，它不知道他们。',
      from: { path: '^src/execution/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^src/(?!execution/|connections/|logging/|i18n/)' },
    },
    {
      name: 'risk-store-only-via-gateway',
      severity: 'error',
      comment:
        '风险限额与越限状态的存储（risk/store.ts）只有 Gateway 的风控模块（risk-guard.ts）能引入：限额与锁的写入口只有一个，面板、Agent、工作区只能经 Gateway 读、经 controller.riskAction 改（决策记录 0021）。',
      from: {
        path: '^packages/execution/src/',
        pathNot: '^packages/execution/src/(risk/|risk-guard\\.ts$)|\\.test\\.tsx?$',
      },
      to: { path: '^packages/execution/src/risk/store\\.ts$' },
    },
    {
      name: 'risk-guard-only-via-gateway',
      severity: 'error',
      comment: 'risk-guard.ts 只有 gateway.ts 引入：别处不能直接对风控下锁、查锁。',
      from: {
        path: '^packages/execution/src/',
        pathNot: '^packages/execution/src/gateway\\.ts$|\\.test\\.tsx?$',
      },
      to: { path: '^packages/execution/src/risk-guard\\.ts$' },
    },
    {
      name: 'execution-venues-only-via-gateway',
      severity: 'error',
      comment:
        '场所（回放场所，将来的实盘场所）只有 Gateway 能引入：除 gateway.ts 以外没有代码能直接对场所下单、改单、撤单（决策记录 0016）。',
      from: {
        path: '^packages/execution/src/',
        pathNot: '^packages/execution/src/gateway\\.ts$|\\.test\\.tsx?$',
      },
      to: { path: '^packages/execution/src/replay-venue\\.ts$' },
    },
    {
      name: 'agent-entry-only-main',
      severity: 'error',
      comment:
        'agent（window.katana 的唯一关口：操作表、权限判定、句柄，决策记录 0018）只有入口 main.tsx 能引入；界面、工作区、外壳都不引入它，Agent 一侧的东西不会漏进界面里。',
      from: { path: '^src/', pathNot: '^src/agent/|^src/main\\.tsx$|\\.(test|spec)\\.tsx?$' },
      to: { path: '^src/agent/' },
    },
    {
      name: 'app-analysis-below-panels',
      severity: 'error',
      comment:
        'analysis（分析组件的目录、平台函数与渲染，决策记录 0011）只依赖 ui、styles、connections、最底层的 logging 与包；面板用它，它不知道面板、工作区、Agent、外壳。' +
        'logging 照 app-logging-is-base「谁都能往里写」：脚本 Worker 建在 analysis 里，它的异常要记进日志（#748）。',
      from: { path: '^src/analysis/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^src/(?!analysis/|ui/|styles/|connections/|time/|i18n/|logging/)' },
    },
    {
      name: 'app-panels-below-workspace',
      severity: 'error',
      comment: '面板只经 panels/kit/host 的接口和 ctx.dispatch 跟宿主打交道，不依赖工作区、Agent、外壳的实现。',
      from: { path: '^src/panels/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^src/(workspace|agent|shell)/|^src/(router|main)\\.tsx$' },
    },
    {
      name: 'app-kit-below-panels',
      severity: 'error',
      comment: 'panels/kit 是所有面板共用的框架，不依赖具体面板。',
      from: { path: '^src/panels/kit/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^src/panels/(?!kit/|catalog\\.ts$)' },
    },
    {
      name: 'app-workspace-below-shell',
      severity: 'error',
      comment: '工作区不依赖 Agent、外壳与入口。',
      from: { path: '^src/workspace/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^src/(agent|shell)/|^src/(router|main)\\.tsx$' },
    },
    {
      name: 'app-agent-below-shell',
      severity: 'error',
      comment: 'Agent 接口走工作区控制器，不依赖外壳与入口。',
      from: { path: '^src/agent/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^src/shell/|^src/(router|main)\\.tsx$' },
    },
    {
      name: 'app-shell-below-entry',
      severity: 'error',
      comment: '外壳不依赖路由与入口。',
      from: { path: '^src/shell/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^src/(router|main)\\.tsx$' },
    },
    {
      name: 'app-dir-has-layer',
      severity: 'error',
      comment:
        'src 下每个顶层目录都要在上面的分层里有位置，否则它不受任何分层规则约束。新开顶层目录先在这里登记，并给它写一条分层规则。',
      from: {
        path: '^src/',
        pathNot:
          '^src/(styles|logging|time|hotkeys|plugins|i18n|ui|connections|ledger|execution|analysis|panels|workspace|agent|shell)/' +
          '|^src/(main|router)\\.tsx$|^src/(flow-worker|paint-worker|script-worker|pine-worker|painters)\\.ts$',
      },
      to: {},
    },
    {
      name: 'chart-parts-not-import-entry',
      severity: 'error',
      comment:
        '图表面板的子目录（drawings、indicators、trade 等）是被规格和主体用的零件，不许反过来引入口 spec.tsx；入口只被登记它的包引。',
      from: { path: '^src/panels/chart/[^/]+/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^src/panels/chart/spec\\.tsx$' },
    },
    {
      name: 'panels-not-sibling',
      severity: 'error',
      comment:
        '面板之间不互相引入（照 VS Code 的 contrib 互不引用）：所有面板共用的放 panels/kit，台账类面板共用的放 panels/ledger-tables。' +
        'panels/packs 是内置包的登记（原 registry.ts 那张导入表拆成几份，决策记录 0056 第 2 步），它本来就要引各个面板的 spec，不在此限。' +
        '现有的跨面板引用记在 .dependency-cruiser-known-violations.json，只许减不许增。',
      from: { path: '^src/panels/([^/]+)/', pathNot: '^src/panels/(kit|ledger-tables|packs)/|\\.test\\.tsx?$' },
      to: { path: '^src/panels/[^/]+/', pathNot: '^src/panels/($1|kit|ledger-tables)/' },
    },
    // 图表包内部分层（照 lightweight-charts 的 model / renderers / gui / api），从下到上：
    // motion → model（数据、坐标轴、窗格、格式；studies 是它用的指标计算）→ render（画法）→ primitives（可画层）→ view（DOM、动效、输入）→ api。
    // data（数据源接口）只依赖 model 的类型。源头在 Console 时由这里把关，图表包要单独维护时把这几条一起搬过去。
    {
      name: 'chart-motion-is-base',
      severity: 'error',
      comment: 'motion 是纯计算（缓动、惯性、补间、淡入淡出），不依赖图表里的其他部分。',
      from: { path: '^packages/chart/src/motion/', pathNot: '\\.test\\.ts$' },
      to: { path: '^packages/chart/src/(?!motion/)' },
    },
    {
      name: 'chart-studies-below-model',
      severity: 'error',
      comment:
        '指标计算只吃 K 线，只依赖 model 里的类型。例外：子路径 ./studies 顺带转出画线的几何（line-geometry.ts，纯函数），服务判画线提醒用（#1991）。',
      from: { path: '^packages/chart/src/studies/', pathNot: '\\.test\\.ts$' },
      to: { path: '^packages/chart/src/(?!studies/|model/types\\.ts$|drawings/line-geometry\\.ts$)' },
    },
    {
      name: 'chart-model-is-pure',
      severity: 'error',
      comment: 'model 只有数据与计算：不碰画法、可画层、DOM、公开接口与数据源。',
      from: { path: '^packages/chart/src/model/', pathNot: '\\.test\\.ts$' },
      to: { path: '^packages/chart/src/(render|primitives|view|api|data)/' },
    },
    {
      name: 'chart-render-below-view',
      severity: 'error',
      comment: 'render 只管画：不碰 DOM 与输入（view）、公开接口与数据源。',
      from: { path: '^packages/chart/src/render/', pathNot: '\\.test\\.ts$' },
      to: { path: '^packages/chart/src/(view|api|data)/' },
    },
    {
      name: 'chart-render-knows-primitive-types-only',
      severity: 'error',
      comment: 'render 调度可画层只认接口类型，不引入具体的可画层（具体的可画层反过来用 render 的画布基本件）。',
      from: { path: '^packages/chart/src/render/', pathNot: '\\.test\\.ts$' },
      to: { path: '^packages/chart/src/primitives/', dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'chart-primitives-below-view',
      severity: 'error',
      comment: '可画层只经 PrimitiveScope 画，不碰 DOM、输入、公开接口与数据源。',
      from: { path: '^packages/chart/src/primitives/', pathNot: '\\.test\\.ts$' },
      to: { path: '^packages/chart/src/(view|api|data)/' },
    },
    {
      name: 'chart-view-below-api',
      severity: 'error',
      comment: 'view 不依赖公开接口层与数据源。',
      from: { path: '^packages/chart/src/view/', pathNot: '\\.test\\.ts$' },
      to: { path: '^packages/chart/src/(api|data)/' },
    },
    {
      name: 'chart-gpu-beside-render',
      severity: 'error',
      comment:
        'gpu（three.js 的舞台与层）跟 render 同一级：只用 model 的数据与计算，不碰 Canvas 画法、可画层、DOM、公开接口与数据源。',
      from: { path: '^packages/chart/src/gpu/', pathNot: '\\.test\\.ts$' },
      to: { path: '^packages/chart/src/(render|primitives|view|api|data|studies)/' },
    },
    {
      name: 'chart-gpu-own-entry',
      severity: 'error',
      comment:
        'gpu 只经它自己的出口（@katanaview/chart/gpu）给出去；包里别的地方不引入它，主出口才不带 three.js。' +
        '例外：render/footprint-gpu.ts 动态引入足迹的 GPU 层（图表包决策记录 0016，#1944）与零 Three.js 原生 WebGPU 足迹（0018）。',
      from: { path: '^packages/chart/src/(?!gpu/|render/footprint-gpu.ts$)' },
      to: { path: '^packages/chart/src/gpu/' },
    },
    {
      name: 'chart-drawings-self-contained',
      severity: 'error',
      comment:
        '绘图核心（drawings/，搬自 lightweight-charts-drawing 的 src/core）跟界面无关：只依赖它自己，不碰引擎的其他部分。',
      from: { path: '^packages/chart/src/drawings/', pathNot: '\\.test\\.ts$' },
      to: { path: '^packages/chart/src/(?!drawings/)' },
    },
    {
      name: 'chart-data-uses-model-types',
      severity: 'error',
      comment: '数据源接口只依赖 model 的类型，不依赖引擎的实现。',
      from: { path: '^packages/chart/src/data/', pathNot: '\\.test\\.ts$' },
      to: { path: '^packages/chart/src/(?!data/|model/types\\.ts$)' },
    },
    {
      name: 'no-test-in-product',
      severity: 'error',
      comment: '产品代码不引入测试文件（test-support.ts 是服务测试共用的工具，算测试文件）。',
      from: { pathNot: '\\.(test|spec)\\.tsx?$|/test-support\\.ts$' },
      to: { path: '\\.(test|spec)\\.tsx?$|/test-support\\.ts$' },
    },
    {
      name: 'no-dev-deps-in-product',
      severity: 'error',
      comment:
        '产品代码不引入开发依赖（测试框架、构建工具只给测试与配置用）。例外：外壳的 electron——electron-builder 要求 electron 装成开发依赖，外壳代码本来就跑在它里面；同时声明为对等依赖的（图表包的 three：使用者自己装，仓库里为了能测试和构建才装成开发依赖）。再一个例外：服务的假 SMTP 收件端 packages/service/src/dev/fake-smtp.ts（#3089），它用开发依赖 smtp-server、mailparser，只给服务的单测与 e2e 引；正式入口的依赖图里本来就没有 dev/（no-sim-in-product 管着），放在 dev/ 是跟别的假上游（fake-okx、fake-qmt-bridge）放一起。',
      from: {
        path: '^(src|packages/[^/]+/src)/',
        pathNot: ['\\.(test|spec)\\.tsx?$', '^packages/service/src/dev/fake-smtp\\.ts$'],
      },
      to: {
        dependencyTypes: ['npm-dev'],
        dependencyTypesNot: ['type-only', 'npm-peer'],
        pathNot: '/node_modules/electron/',
      },
    },
    {
      name: 'no-unresolvable',
      severity: 'error',
      comment:
        '引入的东西必须解析得到。例外：Vite 插件给的虚拟模块 virtual:*（现在只有 virtual:message-classes，scripts/message-classes-plugin.ts，#1506），它构建时才有，不在磁盘上。另一个例外：@katanaview/pine-wasm/pine.wasm?url，包的 exports 指向 .wasm 文件，依赖分析器解析不了二进制扩展名，Vite 认（Pine 引擎的 Worker 用它拿加载地址）；@katanaview/volume-field/volume_field.wasm?url 同理（画图 Worker 里的成交量场，#2819）。再一个例外：@excalidraw/excalidraw/index.css，包的 exports 按 development / production 条件给样式，依赖分析器的解析不认条件，Vite 认。',
      from: {},
      to: {
        couldNotResolve: true,
        pathNot: [
          '^virtual:',
          '^@excalidraw/excalidraw/index\\.css$',
          '^@katanaview/pine-wasm/pine\\.wasm\\?url$',
          '^@katanaview/volume-field/volume_field\\.wasm\\?url$',
        ],
      },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // 构建产物（外壳的 dist 与 release）不是源码，不检查。
    exclude: { path: '^packages/[^/]+/(dist|release)/' },
    // 用 TypeScript 的编译器接口解析，才分得出 import type（#281）。TypeScript 7 没有这套接口，dependency-cruiser 用的是
    // pnpm-workspace.yaml 的 packageExtensions 单独给它配的 6.x；项目自己的 tsc 仍是 7。
    parser: 'tsc',
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.mjs', '.json'],
    },
  },
}
