import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite-plus'

export default defineConfig({
  // Relative asset URLs: the build runs from any static host or file path.
  base: './',
  plugins: [react()],
  test: { environment: 'node', include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'packages/*/src/**/*.test.ts'] },
  // 格式化（Oxfmt，#188）。不格式化的：Markdown（表格会被补空格对齐，改一格动整张表）；脚本生成的 tokens.css
  // （sync-tokens 每次按自己的写法重写）；design/（从 KATANAview 同步来的设计源文件）。
  fmt: {
    semi: false,
    singleQuote: true,
    printWidth: 120,
    ignorePatterns: ['**/*.md', 'src/styles/tokens.css', 'design/**'],
  },
  // 代码检查（Oxlint，带类型信息，#188）。默认规则加 React 插件；关掉的写明为什么。
  lint: {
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
    },
  },
})
