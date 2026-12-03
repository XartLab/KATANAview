import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite-plus'
import { appVersionDefine } from './scripts/app-version-define.ts'
import { serviceHandoffPlugin } from './scripts/service-handoff-plugin.ts'
import landminesRecommended from '@interfere/landmines/configs/recommended.json'
// landmines 的 configs/*.json 是 JSON，rules 的值被推成 string；取 lint.extends 的元素类型来断言。
type LintExtends = NonNullable<NonNullable<Extract<NonNullable<Parameters<typeof defineConfig>[0]>, { lint?: unknown }>['lint']>['extends']>[number]

export default defineConfig({
  // 版本号注入（scripts/app-version-define.ts）。
  define: appVersionDefine,
  // Relative asset URLs: the build runs from any static host or file path.
  base: './',
  // 开发服务器把独立起的本机服务（pnpm dev:service）的地址与 token 交给同源页面（决策记录 0020）；正式构建里没有。
  plugins: [react(), serviceHandoffPlugin()],
  test: {
    environment: 'node',
    include: [
      'src/**/*.test.ts',
      'src/**/*.test.tsx',
      'packages/*/src/**/*.test.ts',
      'packages/*/src/**/*.test.tsx',
      'scripts/**/*.test.ts',
    ],
  },
  // 格式化（Oxfmt，#188）。不格式化的：Markdown（表格会被补空格对齐，改一格动整张表）；脚本生成的 tokens.css
  // （sync-tokens 每次按自己的写法重写）；design/（从 KATANAview 同步来的设计源文件）；
  // public/training/（训练场 demo，#395：原型原样放进来、正式实现时整页删掉重写，不按产品代码维护，格式化会改动原型的每一行）；
  // 工具自己写的缓存（.repowise/、.vscode/、.mcp.json：别的程序按自己的写法写，改了下次运行又变回去）。
  fmt: {
    semi: false,
    singleQuote: true,
    printWidth: 120,
    ignorePatterns: [
      '**/*.md',
      'src/styles/tokens.css',
      'design/**',
      'public/training/**',
      '.repowise/**',
      '.vscode/**',
      '.mcp.json',
    ],
  },
  // 代码检查（Oxlint，带类型信息，#188）。默认规则加 React 插件；关掉的写明为什么。
  lint: {
    // landmines（recommended = correctness + suspicious）：禁掉 AI 写代码时骗过 CI 的写法（假实现、固定 sleep、重试掩盖 flake、条件断言）。
    extends: [landminesRecommended as unknown as LintExtends],
    plugins: ['eslint', 'typescript', 'unicorn', 'oxc', 'react'],
    // 有提示就算没过；用不上的豁免注释（oxlint-disable）也报，免得旧豁免留着。
    options: { typeAware: true, denyWarnings: true, reportUnusedDisableDirectives: 'deny' },
    rules: {
      // 我们的对象多是工厂函数返回的闭包（createChartView 之类），接口里用方法写法但方法不读 this；这条规则分不出来，报的全是这种。
      'typescript/unbound-method': 'off',
      // 图表与面板的热路径用 new Array(n).fill() 预分配（比 Array.from 快），是有意的写法。
      'unicorn/no-new-array': 'off',
      // 下划线开头的参数是有意不用；用解构剩余去掉字段（{ omit: _, ...rest }）是常见写法。
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', ignoreRestSiblings: true }],
      // 断言的说明里直接把数组写进字符串，看得懂就够。
      'typescript/restrict-template-expressions': ['warn', { allowArray: true }],
      // landmines：29 条 no-test-doubles 全是故意的（假 fetch/GPU/AudioContext/剪贴板、注入失败、内存真实实现），整类关掉。
      'landmines/no-test-doubles': 'off',
      // 11 条 no-silent-catch 全在生产代码的 fire-and-forget（void p.catch(() => {})），改要动行为，先关。
      'landmines/no-silent-catch': 'off',
      // 1 条 no-elapsed-time-bound 在 liquidity-stats 模型测试里；这条规则不支持 allow，先关。
      'landmines/no-elapsed-time-bound': 'off',
      // 存量命中按文件棘轮（只减不增）；新文件没有额度，一命中就报。
      'landmines/no-fixed-sleep': [
        'error',
        {
          allow: {
            'packages/chart/src/data/datafeed.test.ts': 24,
            'packages/chart/e2e/interaction.spec.ts': 19,
            'packages/chart/e2e/buttons.spec.ts': 16,
            'packages/market/src/resample-feed.test.ts': 13,
            'e2e/chart-group-sync.spec.ts': 10,
            'packages/market/src/wire/congestion.test.ts': 6,
            'packages/service/src/ws-connection.test.ts': 5,
            'packages/service/src/outbound.test.ts': 4,
            'packages/market/src/wire/conformance.test.ts': 4,
            'src/panels/kit/trade-series.test.ts': 3,
            'packages/kernel/src/analysis/functions.test.ts': 3,
            'src/workspace/windows.test.ts': 2,
            'src/workspace/window-locks.test.ts': 2,
            'packages/service/src/okx/adapter.test.ts': 2,
            'packages/service/src/okx/account/manager.test.ts': 2,
            'packages/service/src/dev/lanes.test.ts': 2,
            'e2e/tape.spec.ts': 2,
            'e2e/chart-link-price-axis.spec.ts': 2,
            'e2e/chart-buttons.spec.ts': 2,
            'e2e/bar-replay.spec.ts': 2,
            'packages/service/src/ws-handshake.test.ts': 1,
            'packages/market/src/wire/protocol.test.ts': 1,
            'packages/chart/e2e/visual.spec.ts': 1,
            'e2e/watchlist.spec.ts': 1,
            'e2e/replay-zone.spec.ts': 1,
            'e2e/chart-trading.spec.ts': 1,
            'e2e/chart-pixels.ts': 1,
            'e2e/chart-cursors.spec.ts': 1,
            'e2e/bid-ask-tape.spec.ts': 1,
          },
        },
      ],
      'landmines/no-conditional-expect': [
        'error',
        {
          allow: {
            'e2e/chart-price-bars.spec.ts': 14,
            'packages/execution/src/risk/actions.test.ts': 6,
            'src/panels/heatmap/heatmap-camera.test.ts': 2,
            'src/agent/gate.test.ts': 2,
            'packages/ledger/src/trips.test.ts': 2,
            'packages/chart/src/model/crosshair-snap.test.ts': 2,
            'packages/chart/src/data/trade-bars.test.ts': 2,
            'e2e/watchlist.spec.ts': 2,
            'e2e/chart-cluster-statistics.spec.ts': 2,
            'src/panels/chart/style-appearance.test.ts': 1,
            'src/panels/chart/interval-input.test.ts': 1,
            'src/panels/chart/canvas-appearance.test.ts': 1,
            'src/panels/catalog.test.ts': 1,
            'src/ledger/backup.test.ts': 1,
            'src/connections/agent-permissions.test.ts': 1,
            'packages/service/src/secrets/vault.test.ts': 1,
            'packages/market/src/wire/protocol.test.ts': 1,
            'packages/market/src/resample-feed.test.ts': 1,
          },
        },
      ],
      'landmines/no-cold-start-in-test': [
        'error',
        {
          allow: {
            'packages/service/src/standalone.test.ts': 11,
            'e2e/okx-account.spec.ts': 7,
            'e2e/local-service.spec.ts': 7,
            'scripts/market-wire-purity.test.ts': 1,
          },
        },
      ],
      'landmines/no-flake-masking': [
        'error',
        {
          allow: {
            'packages/service/src/ws-connection.test.ts': 2,
            'src/panels/market-stats/market-stats-model.test.ts': 1,
            'src/panels/liquidity-stats/liquidity-stats-model.test.ts': 1,
            'src/panels/chart/trade-bar-parity.test.ts': 1,
            'packages/market/src/sim/sim-market.test.ts': 1,
            'packages/market/src/resample-feed.test.ts': 1,
          },
        },
      ],
      'landmines/no-unsignaled-poll': [
        'error',
        {
          allow: {
            'packages/service/src/ws-connection.test.ts': 1,
            'e2e/chart-price-scale.spec.ts': 1,
          },
        },
      ],
      'landmines/no-cold-import-in-test': [
        'error',
        {
          allow: {
            'e2e/logs.spec.ts': 1,
            'e2e/journal.spec.ts': 1,
          },
        },
      ],
    },
  },
})
