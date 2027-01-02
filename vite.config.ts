// SPDX-License-Identifier: AGPL-3.0-only
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { accessSync, constants } from 'node:fs'
import { defineConfig, normalizePath } from 'vite-plus'
import { appVersionDefine } from './scripts/app-version-define.ts'
import { katanauiSourcePlugin } from './scripts/katanaui-source-plugin.ts'
import { assetNamesPlugin } from './scripts/asset-names-plugin.ts'
import { linguiPlugin } from './scripts/lingui-plugin.ts'
import { messageClassesPlugin } from './scripts/message-classes-plugin.ts'
import { serviceHandoffPlugin } from './scripts/service-handoff-plugin.ts'
import { maxWorkers } from './scripts/test-workers.ts'

const TEST_FILES = ['src/**/*.test.ts', 'src/**/*.test.tsx', 'packages/*/src/**/*.test.ts', 'scripts/**/*.test.ts']
const ISOLATED = [
  'src/panels/chart/small-chart-first-frame.test.ts',
  'src/panels/editor/code-editor.test.ts',
  'src/workspace/pane/PaneLayout.test.tsx',
  'packages/chart/src/render/footprint-gpu.test.ts',
  'src/workspace/compare/compare-store.test.ts',
  'src/ui/board-motion.test.ts',
  ...[
    'packages/service',
    'src/connections',
    'src/execution',
    'src/panels/loss-limits',
    'src/panels/risk-board',
  ].flatMap((dir) => [`${dir}/**/*.test.ts`, `${dir}/**/*.test.tsx`]),
  // 图表面板里 vi.mock 的测试留在隔离项目（其中四个放进 shared 直接红，settings-adjust 跟着前面文件的顺序红；mock 与全局 document 的状态留给后面的文件），
  // 其余不隔离：隔离时每个文件重导一遍图表栈，25 个文件 56 s，不隔离 15 s（2026-12-20 实测）。
  'src/panels/order-ticket/TicketTypeMemory.test.tsx',
  'src/panels/chart/copy-price.test.ts',
  'src/panels/kit/market/follow-palette.test.ts',
  'src/panels/chart/settings-adjust.test.tsx',
  'src/panels/chart/hud/ChartStats.test.tsx',
  'src/panels/chart/trade/ChartTradeBar.test.tsx',
  'src/panels/chart/trade/use-limit-lines.test.ts',
  'src/panels/chart/export-data.test.ts',
  'src/panels/chart/hud/legend-feed.test.ts',
  // mock 了 trade-menu：共用 worker 里别的文件先导过 chart-keydown，mock 就不生效（#3679 的 CI 上红）。
  'src/panels/chart/parts/chart-keydown.test.ts',
  // workspace 与 shell 里只有这几个文件在共用 worker 里红（全局单例与 vi.mock 的状态），其余不隔离。
  'src/analysis/script/study-rerun.test.ts',
  'src/analysis/board-density-catalog.test.tsx',
  'src/analysis/ladder-replay-catalog.test.tsx',
  // vi.mock('./use-size')：共用 worker 里别的文件先导过视图或 use-size 时 mock 不生效，导致 SSR 尺寸恒为 0。
  'src/analysis/adapters/keyboard-order.test.tsx',
  'src/workspace/log-writes.test.ts',
  'src/workspace/store.test.ts',
  // 换掉全局 window、document 测拖动的指针跟踪（#2280）；共用 worker 里别的文件留下的全局状态让它在 CI 上红（run 45082693842）。
  'src/workspace/pane/pane-drag.test.ts',
  'src/workspace/pane/PaneLayout.test.tsx',
  'src/shell/connections/DatasetSourcesPane.test.tsx',
  // 台账面板的空态单测 vi.mock 了数据源的订阅（#1076），共用 worker 里 mock 不生效。
  'src/panels/ledger-tables/empty-states.test.tsx',
  // 自选的服务端渲染替换订阅和日线准备，不能复用已加载真实订阅的模块。
  'src/panels/watchlist/WatchlistBody.test.tsx',
  // 监控页 vi.mock 了 use-monitor 与 use-ledger：RunCenterBody.test 先在共用 worker 里加载了真模块时 mock 不生效（#3035 改了运行中心的引入后文件次序变了，两条红）。
  'src/panels/run-center/MonitorView.test.tsx',
  // 两个确认框测试对 ConsoleDialog 的渲染方式不同，不能共享模块缓存。
  'src/panels/run-center/run-center-instances.test.tsx',
  'src/panels/run-center/attention.test.tsx',
  // 替换了 ConfirmOrder：别的文件先加载过真的确认框时 mock 不生效。
  'src/panels/order-book/BookTrade.test.tsx',
  // 订单报告（#3628）自己替换 ConsoleDialog：同一 worker 里别的文件先加载过换了样子的对话框时，标题渲染不出来。
  'src/agent/order-report.test.tsx',
  // Agent 的品种搜索与 K 线（#3105）vi.mock 了 service-sources 换成模拟行情的链路：gate.test 先在共用 worker 里加载了真模块时 mock 不生效（本机实测同跑两条红）。
  'src/agent/market.test.ts',
  'src/agent/script-ops.test.ts',
  // All Prices 的工作区验收也替换 service-sources，同样需要独立模块缓存。
  'src/agent/all-prices-acceptance.test.ts',
  // 在测试里起 Vite 开发服务器的：关掉以后模块图仍留在内存里（共用 worker 里实测 react-dom 源码留了 9 份），
  // 单独的 worker 跑完就整个回收。新写这类测试也列进来。
  'src/shell/TradeDesk.test.tsx',
  'src/shell/TrialBar.test.tsx',
  'src/shell/agents/TodayProvider.test.tsx',
  'src/shell/connections/ConnectionsDialog.test.tsx',
  'src/shell/search-field-ime.test.tsx',
  'src/panels/watchlist/watchlist-search-ime.test.tsx',
  'src/panels/kit/toolbar/MenuEntries.test.tsx',
  'src/panels/run-center/InstancesView.test.tsx',
  'src/panels/run-center/PlanLevelsDialog.test.tsx',
  'src/panels/inbox/inbox-body.test.ts',
  'src/panels/alice-session/ToolCard.test.tsx',
  'src/panels/alice-session/AliceSessionBody.test.tsx',
  'src/panels/alice-session/ChatThread.test.tsx',
  'src/panels/chart/ashare-chart.test.ts',
]
// 计时门限的性能测试：门限按安静机器上的热读定（见各文件开头），跟其余几百个文件并发跑时会被抢 CPU。
// 2026-11-10 在 16 核机器上实测 read-perf 整段读中位数：单独跑 36 ms，全量并发跑 100.7 ms；CI 上 144.6 ms 超 135 ms 门限（run 42687166369）。
// 所以单开一个 project，排在最后一组（sequence.groupOrder），等其余测试跑完再单独跑。
// paper-performance（最长停顿 50 ms）同理：本机单独跑最长 5~6 ms；CI 分片里与别的文件并发时测到过 51.5、74.6、97.9 ms。
const PERF = ['packages/service/src/warehouse/read-perf.test.ts', 'scripts/paper-performance.test.ts']
// 单测的临时目录在 Linux 上放进内存盘 /dev/shm（#2215）。交易库（SQLite synchronous=FULL）、数据仓库（写完 fsync 文件与目录）
// 每次落盘都要 fsync；CI 上两个 runner 与浏览器分片同在一台机器写盘，fsync 要等别人的脏页一起刷，单次几百毫秒，
// 一条用例几十次 fsync 就过 5 秒（2026-11-21 本机两路 dd 写盘时实测 fsync p90 277 ms、最长 835 ms，
// trading-storage 首条 4.5 s、backfill 多条超时；临时目录换到 /dev/shm 后同样负载下 0.5 s、全过）。
// 单测验的是重启与进程被杀后的语义，进程死了页缓存还在，用不着真落盘；断电语义本来就没测（warehouse/file.ts 开头）。
// 全量单测临时目录峰值约 6 MB（同日实测）。没有 /dev/shm 或不可写（Windows、macOS、某些容器）就照旧用系统临时目录。
const TEST_TMPDIR = (() => {
  if (process.platform !== 'linux') return undefined
  try {
    accessSync('/dev/shm', constants.W_OK)
    return '/dev/shm'
  } catch {
    return undefined
  }
})()

// 工作台与白板是开发入口。组件试验台和浏览器测试由 e2e/vite.config.ts 独立启动。
const devEntries = ['index.html', 'design/account-board/index.html']
const root = normalizePath(import.meta.dirname)
const workbenchTests =
  'src/ui/Loading.test.tsx src/panels/kit/lazy-body.test.ts src/shell/menus/quick-search-model.test.ts packages/chart/src/data/datafeed.test.ts src/panels/backtest src/panels/run-center src/panels/chart/indicators src/panels/chart/replay src/panels/chart/trade src/panels/chart/spec.test.ts'

export default defineConfig({
  // 版本号注入（scripts/app-version-define.ts）。
  define: appVersionDefine,
  // Relative asset URLs: the build runs from any static host or file path.
  base: './',
  server: {
    // 隐藏目录只排除本项目下的，开发者在隐藏目录里的 worktree 仍需要热更新。
    watch: {
      ignored: [
        `${root}/.*/**`,
        '**/test-results/**',
        '**/playwright-report/**',
        '**/coverage/**',
        '**/blob-report/**',
      ],
    },
    warmup: process.env.VITEST
      ? undefined
      : {
          clientFiles: [
            './src/main.tsx',
            './src/router.tsx',
            './src/panels/chart/ChartBody.tsx',
            './src/panels/backtest/BacktestBody.tsx',
            './src/panels/run-center/RunCenterBody.tsx',
          ],
        },
  },
  // 开发服务器把独立起的本机服务（pnpm dev:service）的地址与 token 交给同源页面（决策记录 0020）；正式构建里没有。
  // 国际化（#382）：lingui 插件在导入时编译 PO 目录，并用原生的宏转换展开 t / <Trans>（不经 Babel）。
  // 两个 Worker 是单独打的包，插件要另给一份（不给会在 Worker 引到文案时报 .po 解析失败）。
  plugins: [
    react(),
    // @katana-ui/react 的样式用 Tailwind（决策记录 0049）；只处理带 Tailwind 指令的那份 ui.css，别的 CSS 原样过。
    tailwindcss(),
    linguiPlugin(),
    messageClassesPlugin(),
    assetNamesPlugin(),
    serviceHandoffPlugin(),
    // 设了 KATANAUI_DIR 时开发服务器直接用本机 KatanaUI 克隆的源码（scripts/katanaui-source-plugin.ts）；没设就没有这个插件。
    katanauiSourcePlugin(),
  ],
  // 指标脚本的编译器（AssemblyScript + binaryen，约 15 MB，决策记录 0036）本身是 ES 模块，只在 Worker 里用到脚本时才加载：
  // 不让开发服务器启动时预打包它，否则每次冷启动都多打一个 15 MB 的包（外加 30 MB 的 source map），页面首开慢一截。
  // zod 不预构建：应用（A2UI 目录）用 zod 3、market/service 用 zod 4，预构建按裸名 `zod` 只留一份，会把两边混成一个版本
  optimizeDeps: {
    entries: devEntries,
    // 2026-12-24 冷启动实测：首次加载热力图时发现这两个子路径会重做预构建并整页刷新。
    include: [
      '@web3icons/react/dynamic',
      'three/addons/lines/LineSegmentsGeometry.js',
      'three/addons/lines/webgpu/LineSegments2.js',
    ],
    exclude: ['assemblyscript', 'zod'],
  },
  worker: { format: 'es', plugins: () => [linguiPlugin(), messageClassesPlugin()] },
  test: {
    environment: 'node',
    maxWorkers,
    // KatanaUI 0.8.0 的 use-type-to-search 导入了不带扩展名的 ./ime，交给 Vite 和浏览器构建共用解析规则。
    server: { deps: { inline: ['@katana-ui/react'] } },
    // CI 上另写一份 JUnit（junit-reports/ 已在 .gitignore），自托管 runner 的 ci-pool 靠它认出每条单测的红绿与偶发失败。
    reporters: process.env.CI ? ['default', ['junit', { outputFile: 'junit-reports/junit-unit.xml' }]] : ['default'],
    // 每个测试文件开始前切回中文（src/i18n/test-locale.ts 写了为什么）。
    setupFiles: ['scripts/test-real-timers.ts', 'scripts/test-html-element.ts', 'src/i18n/test-locale.ts'],
    // 断言里的时刻按 UTC 写（CI 的 Linux 机器就是 UTC）；本机在别的时区会红，固定下来。
    // 外面环境里设的引擎地址不带进测试：要连引擎的用例自己给地址。
    env: { TZ: 'UTC', KATANA_ENGINE_URL: 'off', KATANA_TDX_ROOTS: '', ...(TEST_TMPDIR && { TMPDIR: TEST_TMPDIR }) },
    // 单测分两个 project（#1008）：shared 不隔离（同一个 worker 里的文件共用已加载的模块，省掉重复求值），
    // isolated 每个文件各用一个全新的环境。ISOLATED 里的文件靠模块级单例、vi.mock、定时器或端口，在共用 worker 里会被别的文件的状态带红。
    projects: [
      {
        extends: true,
        test: { name: 'shared', isolate: false, include: TEST_FILES, exclude: [...ISOLATED, ...PERF] },
      },
      { extends: true, test: { name: 'isolated', include: ISOLATED, exclude: ['**/node_modules/**', ...PERF] } },
      { extends: true, test: { name: 'perf', include: PERF, sequence: { groupOrder: 1 } } },
    ],
    // 转换好的模块存进 node_modules/.vitest-cache，再跑时不重新转换（重装依赖时随 node_modules 一起清掉）。
    // 2026-10-22 在 4 核机器上实测：单测从约 100 s 到约 95 s，转换耗时占比 9% → 3%。
    fsModuleCache: true,
    // 默认 5000ms 对整仓扫描类单测不够：2026-12-09 run 48338744336 里 check-typography 17.3 s、market-wire-purity 11.3 s、
    // shared-mock-leak 6.5 s，12-06 起 12 个失败的门禁运行里有 19 处 5000ms 超时。30 s 留够余量，仍能拦住真卡死的用例。
    // 30 s → 90 s（2026-12-28）：合并机器人那台一忙，report-queue 单独 14 s 内的用例撞过 30 s。只放宽等多久，断言不变；
    // 真卡死照样拦，只是晚一分钟报。
    testTimeout: 90_000,
    hookTimeout: 90_000,
  },
  // Vite+ 任务图与缓存（#2088）：门禁拆成互不依赖的小任务并行跑，输入没变就命中缓存。
  // 不手写 cache.input：Vite+ 自动记录命令读过的文件（fspy），手列的路径漏一个就会误命中（#2088 实测改成自动）。
  // 并行度默认 4，本机 16 核用 `vp run --concurrency-limit 16 gate:all`。
  run: {
    tasks: {
      'workbench:watch': {
        command: `vp test watch --ui --api.host 127.0.0.1 --api.port 51204 --api.strictPort ${workbenchTests}`,
        cache: false,
      },
      'workbench:serve': {
        command:
          'vp dev --experimentalBundle --config vite.workbench.config.ts --host 127.0.0.1 --port 5173 --strictPort',
        cache: false,
      },
      'workbench:loop': {
        command: 'echo workbench:loop',
        dependsOn: ['workbench:serve', 'workbench:watch'],
        cache: false,
      },
      'workbench:unit': { command: `vp test run ${workbenchTests}` },
      'workbench:types': { command: 'tsrs -p tsconfig.json' },
      'workbench:lint': {
        command:
          'vp lint vite.config.ts vite.workbench.config.ts src/router.tsx src/shell/App.tsx src/shell/menus/QuickSearch.tsx src/workspace/preload-panels.ts src/panels/kit/lazy-body.ts src/ui src/panels/backtest src/panels/run-center src/panels/chart',
      },
      'workbench:verify': {
        command: 'echo workbench:verify',
        dependsOn: ['workbench:lint', 'workbench:types', 'workbench:unit'],
        cache: false,
      },
      'g:check': { command: 'vp check' },
      // 结构规则只在 package.json 定义。还要检查未跟踪的新目录，不能复用只有旧文件的检查结果（#3079）。
      'g:structure': { command: 'pnpm lint:structure', cache: false },
      'g:docs': { command: 'pnpm lint:docs' },
      'g:dead': { command: 'pnpm lint:dead' },
      'g:license': { command: 'pnpm lint:license' },
      'g:names': { command: 'pnpm lint:names' },
      'g:scratchpad': { command: 'pnpm lint:scratchpad' },
      'g:ratchet': { command: 'pnpm lint:ratchet' },
      'g:i18n': { command: 'pnpm lint:i18n' },
      'g:typecheck': { command: 'pnpm typecheck:fast' },
      'g:unit': { command: 'vp test run' },
      'g:packs': { command: 'pnpm lint:packs' },
      'gate:all': {
        command: 'echo gate:all',
        cache: false,
        // g:i18n（Windows 上 extract 的排序和 Linux 不同，4 个目录报不同步）、g:unit（本机还剩 11 条红：merge-batch、check-* 超时、read-perf、data-check，见 #2088）
        // 先不进聚合：一个任务红会中止其余，等它们在 main 上绿了再并进来。
        dependsOn: [
          'g:check',
          'g:ratchet',
          'g:structure',
          'g:docs',
          'g:dead',
          'g:license',
          'g:names',
          'g:scratchpad',
          'g:typecheck',
        ],
      },
    },
  },
  // 格式化（Oxfmt，#188）。不格式化的：Markdown（表格会被补空格对齐，改一格动整张表）；design/（设计源文件与设计稿存档）；
  // public/training/（训练场 demo，#395：原型原样放进来、正式实现时整页删掉重写，不按产品代码维护，格式化会改动原型的每一行）、
  // .changes/（CHANGELOG 片段与版本节，changie 写、changie 读，格式归它管）。
  // factory/ 是第三方代码（issue-factory，GPL-3.0），保持上游原样，不格式化（#1496）。
  // agentskills.lock.json、agentskills.patches/ 由 Agentskills 的 agentskills_sync.py 写、读，格式归它管。
  fmt: {
    semi: false,
    singleQuote: true,
    printWidth: 120,
    ignorePatterns: [
      '**/*.md',
      'design/**',
      'public/training/**',
      '.changes/**',
      'factory/**',
      'agentskills.lock.json',
      'agentskills.patches/**',
      // 录下的新闻服务响应，原样存（scripts/record-news-fixtures.mjs 写出，重录要得到同样的字节）
      'e2e/fixtures/news/*.json',
      // 从平台函数表生成（UPDATE_MCP_CONTRACT=1 跑 src/agent/mcp-contract.test.ts），按字节比对
      'docs/architecture/mcp-tools.contract.json',
    ],
  },
  // 代码检查（Oxlint，带类型信息，#188）。默认规则加 React 插件；关掉的写明为什么。
  lint: {
    plugins: ['eslint', 'typescript', 'unicorn', 'oxc', 'react'],
    // 有提示就算没过；用不上的豁免注释（oxlint-disable）也报，免得旧豁免留着。
    options: { typeAware: true, denyWarnings: true, reportUnusedDisableDirectives: 'deny' },
    // 国际化门禁（#382）：界面文案不许把中文直接写在代码里，见 scripts/lint/i18n-plugin.mjs。
    jsPlugins: ['./scripts/lint/i18n-plugin.mjs', './scripts/lint/ui-clock-plugin.mjs'],
    // design/ 是设计稿存档（组件卡预览、样机），不是产品代码，不进代码检查。
    // pine/vendor 是原样搬来的上游源码（见那里的 README）：不按本仓库的规则查，改它只为能编译。
    ignorePatterns: ['design/**', 'packages/chart/src/studies/pine/vendor/**'],
    rules: {
      // 我们的对象多是工厂函数返回的闭包（createChartView 之类），接口里用方法写法但方法不读 this；这条规则分不出来，报的全是这种。
      'typescript/unbound-method': 'off',
      // 图表与面板的热路径用 new Array(n).fill() 预分配（比 Array.from 快），是有意的写法。
      'unicorn/no-new-array': 'off',
      // 下划线开头的参数是有意不用；用解构剩余去掉字段（{ omit: _, ...rest }）是常见写法。
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', ignoreRestSiblings: true }],
      // 断言的说明里直接把数组写进字符串，看得懂就够。
      'typescript/restrict-template-expressions': ['warn', { allowArray: true }],
      'katana-i18n/no-cjk-literal': 'error',
      'katana-clock/no-direct-system-time': 'error',
    },
    // 测试与测试夹具、e2e、脚本、配置不是界面文案。
    overrides: [
      {
        files: [
          '**/*.test.*',
          '**/test-*.ts',
          '**/*-test-*.ts',
          '**/*-test-env.ts*',
          '**/scripts/**',
          'e2e/**',
          'packages/*/e2e/**',
          'packages/*/bench/**',
          '*.config.ts',
          '*.cjs',
          // 体检命令（决策记录 0046）是开发者在终端里跑的工具，报告用中文写，不进界面、不翻译。
          'packages/service/src/data-check/**',
          // 扩展包装载层（决策记录 0052）的报错与命令行输出是装包的人（开发者）在终端里读的，同体检命令，用中文写，不进界面、不翻译。
          'packages/service/src/packs/**',
          // 样板包的运行器：中文是上游 UZI-Skill 的字段名与流派名（数据，不是界面文案），界面文案走包自己的 .po（#2060）。
          'packages/service/example-packs/**',
          // 假新闻服务只在测试里用，没录到时回给测试的那句话是写给开发者的。
          'packages/service/src/dev/fake-newsnow.ts',
          // 假引擎照抄 k-atana 的中文拒绝原因，界面测试要看到跟真引擎一样的话。
          'packages/service/src/dev/fake-engine.ts',
        ],
        rules: { 'katana-i18n/no-cjk-literal': 'off' },
      },
      {
        files: [
          '**/*.test.*',
          '**/test-*.ts',
          '**/*-test-*.ts',
          '**/*-test-env.ts*',
          '**/scripts/**',
          'e2e/**',
          'packages/**',
          '*.config.ts',
          '*.cjs',
          'src/time/ui-clock.ts',
        ],
        rules: { 'katana-clock/no-direct-system-time': 'off' },
      },
    ],
  },
})
