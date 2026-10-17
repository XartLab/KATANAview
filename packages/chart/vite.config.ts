// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from 'vite-plus'

// 图表包自己的 Vite+ 配置。图表要能单独成仓库（KatanaViewChart），格式化与代码检查的配置自己带一份，
// 跟 KatanaConsole 根目录的 vite.config.ts 一致，改的时候两边一起改；在 Console 里跑时用的是根目录那份。
export default defineConfig({
  // 单元测试：Node 环境，只跑 src 里的 *.test.ts；浏览器里的行为在 e2e/（Playwright）。
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
  // 格式化（Oxfmt）：无分号、单引号、行宽 120；Markdown 不格式化（表格会被补空格对齐，改一格动整张表）。
  fmt: {
    semi: false,
    singleQuote: true,
    printWidth: 120,
    ignorePatterns: ['**/*.md'],
  },
  // 代码检查（Oxlint，带类型信息）：有一条提示就不过；用不上的豁免注释也报。
  lint: {
    plugins: ['eslint', 'typescript', 'unicorn', 'oxc'],
    options: { typeAware: true, denyWarnings: true, reportUnusedDisableDirectives: 'deny' },
    rules: {
      // 对象多是工厂函数返回的闭包（createChartView 之类），接口里用方法写法但方法不读 this；这条规则分不出来。
      'typescript/unbound-method': 'off',
      // 热路径用 new Array(n).fill() 预分配（比 Array.from 快），是有意的写法。
      'unicorn/no-new-array': 'off',
      // 下划线开头的参数是有意不用；用解构剩余去掉字段（{ omit: _, ...rest }）是常见写法。
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', ignoreRestSiblings: true }],
      // 断言的说明里直接把数组写进字符串，看得懂就够。
      'typescript/restrict-template-expressions': ['warn', { allowArray: true }],
    },
  },
})
