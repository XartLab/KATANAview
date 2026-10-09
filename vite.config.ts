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
  // 代码检查等第 3 步过完现有的提示再打开。
  check: { lint: false },
})
