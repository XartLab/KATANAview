// vitest 专用 stub：真实 @katana/terminal 包（packages/tv-chart）依赖一个
// 仓库里实际不存在的 tsconfig.base.json（预置于 packages/tv-chart/tsconfig.json 的
// extends 字段，非本次改动引入，pnpm build / tsc --noEmit 都能正常跳过，只有
// vitest 的 oxc 转换器在解析该包 tsconfig 时会报错）。
// 注册表测试不渲染 TvTerminalPanel，只需要 spec.component 是一个已定义的组件引用，
// 用这个 stub 顶替真实包即可，避免测试跑起来要转换整棵 TT 组件树。
// 参见 vitest.config.ts 的 resolve.alias。

type TradingTerminalMock = ((props: Record<string, unknown>) => null) & {
  mock: { calls: Array<[Record<string, unknown>]> }
  mockClear: () => void
}

export const TradingTerminal: TradingTerminalMock = Object.assign(
  (props: Record<string, unknown>) => {
    TradingTerminal.mock.calls.push([props])
    return null
  },
  {
    mock: { calls: [] as Array<[Record<string, unknown>]> },
    mockClear() {
      this.mock.calls.length = 0
    },
  },
)
export function createMockDatafeed(): unknown {
  return {}
}
export function injectReplayButton(): void {}
export const DARK_OVERRIDES: Record<string, unknown> = {}
export type TvTradingDatafeed = unknown
export type TvWidget = unknown
