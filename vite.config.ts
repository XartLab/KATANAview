// SPDX-License-Identifier: AGPL-3.0-only
import { lingui } from '@lingui/vite-plugin'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite-plus'
import { appVersionDefine } from './scripts/app-version-define.ts'
import { messageClassesPlugin } from './scripts/message-classes-plugin.ts'
import { serviceHandoffPlugin } from './scripts/service-handoff-plugin.ts'

const TEST_FILES = ['src/**/*.test.ts', 'src/**/*.test.tsx', 'packages/*/src/**/*.test.ts', 'scripts/**/*.test.ts']
const ISOLATED = [
  ...[
    'packages/service',
    'src/connections',
    'src/execution',
    'src/panels/chart',
    'src/panels/loss-limits',
    'src/panels/risk-board',
  ].flatMap((dir) => [`${dir}/**/*.test.ts`, `${dir}/**/*.test.tsx`]),
  // workspace 与 shell 里只有这几个文件在共用 worker 里红（全局单例与 vi.mock 的状态），其余不隔离。
  'src/analysis/script/study-rerun.test.ts',
  'src/workspace/alert-monitor.test.ts',
  'src/workspace/log-writes.test.ts',
  'src/workspace/store.test.ts',
  'src/shell/DatasetSourcesPane.test.tsx',
  // 台账面板的空态单测 vi.mock 了数据源的订阅（#1076），共用 worker 里 mock 不生效。
  'src/panels/ledger-tables/empty-states.test.tsx',
]

export default defineConfig({
  // 门禁任务（vp run）：命中缓存的任务输入没变就不重跑，改一点再跑只付改动那部分的钱（#1708）。
  // package.json 的同名脚本（test、typecheck、build、lint:*）只转给这里，CI 与本机命令不变。
  // 任务名不许与 package.json 的脚本同名，所以都带 gate: 前缀。缓存按命令拆开：数组里的每条命令各缓存各的，
  // 所以 build 与 typecheck 共用 gate:tsc 这一条缓存。写文件的（token 同步）、跑测试的、起进程打包的不缓存。
  // 输入由 vp 追踪文件读取自动推断，不手写 input 清单（手写的清单漏一项就是读到旧结果）。
  run: {
    cache: { scripts: false, tasks: true },
    tasks: {
      'gate:tokens': { command: 'node scripts/sync-tokens.mjs', cache: false },
      'gate:tsc': { command: 'tsc -p tsconfig.json' },
      'gate:typecheck': {
        dependsOn: ['gate:tsc'],
        command: [
          'pnpm --filter @katanaview/alerts typecheck',
          'pnpm --filter @katanaview/ledger typecheck',
          'pnpm --filter @katanaview/execution typecheck',
          'pnpm --filter @katanaview/chart typecheck',
          'pnpm --filter @katanaview/service typecheck',
          'pnpm --filter @katanaview/desktop typecheck',
        ],
      },
      'gate:build': { command: 'vp build', dependsOn: ['gate:tokens', 'gate:tsc'], cache: false },
      'gate:check': { command: 'vp check' },
      'gate:structure': {
        command: [
          'ls-lint',
          'depcruise src packages --config .dependency-cruiser.cjs --ignore-known',
          'node scripts/check-components.mjs src',
          'node scripts/check-typography.mjs',
        ],
      },
      'gate:docs': { command: 'node scripts/check-docs.mjs' },
      'gate:dead': { command: 'knip --no-progress', cache: false },
      'gate:license': { command: 'node scripts/check-license.mjs' },
      'gate:names': { command: 'node scripts/check-internal-names.mjs' },
      'gate:scratchpad': { command: 'node scripts/check-scratchpad.mjs' },
      // 检查器在 design-pipeline 仓库（路径用环境变量 DESIGN_PIPELINE），不在输入里，所以不缓存；找不到它就跳过。
      'gate:practice': { command: 'node scripts/check-browser-practice.mjs', cache: false },
      'gate:i18n': {
        command: ['lingui check sync --clean', 'lingui check missing', 'node scripts/check-i18n-catalogs.mjs'],
      },
      'gate:packs': {
        command: 'pnpm --workspace-concurrency=1 --filter @katanaview/chart --filter @katanaview/market run pack:check',
        cache: false,
      },
      'gate:test': {
        // 打包检查放在单测之后（与原先 && 链的次序一致）：它起子进程打包，不缓存。
        command: ['vp test run', 'pnpm lint:packs'],
        cache: false,
        dependsOn: [
          'gate:check',
          'gate:structure',
          'gate:docs',
          'gate:dead',
          'gate:license',
          'gate:names',
          'gate:scratchpad',
          'gate:i18n',
        ],
      },
    },
  },
  // 提交前只查暂存的文件（vp staged，由 .vite-hooks/pre-commit 调；#1708）：格式与代码检查随改动走，全量门禁留给 CI。
  staged: {
    '*.{ts,tsx,js,jsx,mjs,cjs,json,css}': 'vp check --fix',
  },
  // 版本号注入（scripts/app-version-define.ts）。
  define: appVersionDefine,
  // Relative asset URLs: the build runs from any static host or file path.
  base: './',
  // 开发服务器把独立起的本机服务（pnpm dev:service）的地址与 token 交给同源页面（决策记录 0020）；正式构建里没有。
  // 国际化（#382）：lingui 插件在导入时编译 PO 目录，并用原生的宏转换展开 t / <Trans>（不经 Babel）。
  // 两个 Worker 是单独打的包，插件要另给一份（不给会在 Worker 引到文案时报 .po 解析失败）。
  plugins: [react(), lingui({ macroTransform: true }), messageClassesPlugin(), serviceHandoffPlugin()],
  // 指标脚本的编译器（AssemblyScript + binaryen，约 15 MB，决策记录 0036）本身是 ES 模块，只在 Worker 里用到脚本时才加载：
  // 不让开发服务器启动时预打包它，否则每次冷启动都多打一个 15 MB 的包（外加 30 MB 的 source map），页面首开慢一截。
  // zod 不预构建：应用（A2UI 目录）用 zod 3、market/service 用 zod 4，预构建按裸名 `zod` 只留一份，会把两边混成一个版本
  optimizeDeps: { exclude: ['assemblyscript', 'zod'] },
  worker: { format: 'es', plugins: () => [lingui({ macroTransform: true }), messageClassesPlugin()] },
  test: {
    environment: 'node',
    setupFiles: ['./scripts/vitest-html-element.ts'],
    // 单测分两个 project（#1008）：shared 不隔离（同一个 worker 里的文件共用已加载的模块，省掉重复求值），
    // isolated 每个文件各用一个全新的环境。ISOLATED 里的文件靠模块级单例、vi.mock、定时器或端口，在共用 worker 里会被别的文件的状态带红。
    projects: [
      {
        extends: true,
        test: { name: 'shared', isolate: false, include: TEST_FILES, exclude: ISOLATED },
      },
      { extends: true, test: { name: 'isolated', include: ISOLATED } },
    ],
    // 转换好的模块存进 node_modules/.vitest-cache，再跑时不重新转换（重装依赖时随 node_modules 一起清掉）。
    // 2026-10-22 在 4 核机器上实测：单测从约 100 s 到约 95 s，转换耗时占比 9% → 3%。
    fsModuleCache: true,
  },
  // 格式化（Oxfmt，#188）。不格式化的：Markdown（表格会被补空格对齐，改一格动整张表）；脚本生成的 tokens.css
  // （sync-tokens 每次按自己的写法重写）；design/（设计源文件与设计稿存档）；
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
      'src/styles/tokens.css',
      'design/**',
      'public/training/**',
      '.changes/**',
      'factory/**',
      'agentskills.lock.json',
      'agentskills.patches/**',
    ],
  },
  // 代码检查（Oxlint，带类型信息，#188）。默认规则加 React 插件；关掉的写明为什么。
  lint: {
    plugins: ['eslint', 'typescript', 'unicorn', 'oxc', 'react'],
    // 有提示就算没过；用不上的豁免注释（oxlint-disable）也报，免得旧豁免留着。
    options: { typeAware: true, denyWarnings: true, reportUnusedDisableDirectives: 'deny' },
    // 国际化门禁（#382）：界面文案不许把中文直接写在代码里，见 scripts/lint/i18n-plugin.mjs。
    jsPlugins: ['./scripts/lint/i18n-plugin.mjs'],
    // design/ 是设计稿存档（组件卡预览、样机），不是产品代码，不进代码检查。
    ignorePatterns: ['design/**'],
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
        ],
        rules: { 'katana-i18n/no-cjk-literal': 'off' },
      },
    ],
  },
})
