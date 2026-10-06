// 包与目录之间的依赖规则（dependency-cruiser，`pnpm lint:structure`）。违反即门禁红。
// 依赖只往一个方向走：应用 → @katanaview/market → @katanaview/chart。图表包内部的分层规则在
// packages/chart/.dependency-cruiser.cjs（它要能单独成仓库）。
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: '不许运行时的循环依赖（加载顺序会出错，也说明职责没分清）。只经过 import type 的环不算：类型在编译后就没了。',
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ['type-only'] } },
    },
    {
      name: 'chart-standalone',
      severity: 'error',
      comment: '图表包要能单独成仓库：不依赖应用，也不依赖市场包。',
      from: { path: '^packages/chart/' },
      to: { path: '^(src|packages/market)/' },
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
      comment: '市场包只用图表包定义的接口类型（Bar、Datafeed，照 TradingView 的数据源适配器），不调用图表包的代码。',
      from: { path: '^packages/market/src/' },
      to: { path: '^packages/chart/', dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'app-uses-package-entry',
      severity: 'error',
      comment: '应用只能从包的出口（@katanaview/chart、@katanaview/market）引入，不许伸手进包的内部文件。',
      from: { path: '^src/' },
      to: { path: '^packages/[^/]+/src/(?!index\\.ts$)' },
    },
    {
      name: 'package-uses-package-entry',
      severity: 'error',
      comment: '包与包之间也只走出口。',
      from: { path: '^packages/([^/]+)/' },
      to: { path: '^packages/[^/]+/src/(?!index\\.ts$)', pathNot: '^packages/$1/' },
    },
    // 应用内部分层，从下到上：styles → ui、connections → panels（kit 在 chart 之下）→ workspace → agent → shell → router、main。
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
      comment: 'ui 是组件卡的实现，只依赖 styles；不知道面板、工作区、外壳。',
      from: { path: '^src/ui/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^src/(?!ui/|styles/)' },
    },
    {
      name: 'app-connections-standalone',
      severity: 'error',
      comment: 'connections（数据源与品种目录）只依赖市场包与图表包的接口，不依赖应用里的其他目录。',
      from: { path: '^src/connections/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^src/(?!connections/)' },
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
      name: 'no-test-in-product',
      severity: 'error',
      comment: '产品代码不引入测试文件。',
      from: { pathNot: '\\.(test|spec)\\.tsx?$' },
      to: { path: '\\.(test|spec)\\.tsx?$' },
    },
    {
      name: 'no-dev-deps-in-product',
      severity: 'error',
      comment: '产品代码不引入开发依赖（测试框架、构建工具只给测试与配置用）。',
      from: { path: '^(src|packages/[^/]+/src)/', pathNot: '\\.(test|spec)\\.tsx?$' },
      to: { dependencyTypes: ['npm-dev'], dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'no-unresolvable',
      severity: 'error',
      comment: '引入的东西必须解析得到。',
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // TypeScript 7 还没有给 dependency-cruiser 用的编译器接口；swc 解析器能分出 import type，也不需要它。
    parser: 'swc',
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.mjs', '.json'],
    },
  },
}
