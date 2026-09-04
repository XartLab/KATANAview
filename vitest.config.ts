// 仓内首个 vitest 配置：仅覆盖注册表完整性检查（面板清单契约），不跑组件渲染测试。
const configRoot = decodeURIComponent(new URL('.', import.meta.url).pathname)
  .replace(/^\/([A-Za-z]:)/, '$1')

const vitestConfig = {
  test: {
    environment: 'node',
    include: ['**/*.test.ts', '**/*.test.tsx'],
    exclude: ['node_modules/**', '.next/**', '**/..tv-udf-adapter/**'],
  },
  resolve: {
    alias: {
      '@': configRoot,
      // packages/tv-chart（@katana/terminal）的 tsconfig.json 引用了仓库里实际不存在的
      // tsconfig.base.json（预置状态，非本次改动引入）；pnpm build / tsc --noEmit 都不受影响，
      // 只有 vitest 的 oxc 转换器解析该包会报错。注册表测试不渲染 TT 组件，用 stub 顶替即可。
      '@katana/terminal': decodeURIComponent(
        new URL('./test/stubs/katana-terminal.ts', import.meta.url).pathname,
      ).replace(/^\/([A-Za-z]:)/, '$1'),
    },
  },
}

export default vitestConfig
