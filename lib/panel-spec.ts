// 面板清单（PanelSpec）契约：每个面板文件导出自己的 spec，注册表从 spec 数组推导全部接线。
// 加面板 = 写一个文件；不再需要同步编辑 dashboard.tsx 的 5 处手工接线。
// 词汇见仓根 CONTEXT.md「面板清单 / 面板实例」。

// Keep this contract independent from the React package so type-only consumers
// (registries, persistence, and tests) do not need React's declarations.
type ComponentType<Props> = (props: Props) => unknown

// 面板数据通路：HOT 主时钟驱动 kd-feed 订阅 / WARM 低频快照 / SLOW 请求式查询 / HYBRID worker-job 混合 / AUDIT 审计只读
export type PanelLane = {
  tier: 'HOT' | 'WARM' | 'SLOW' | 'HYBRID' | 'AUDIT'
  transport: 'kd-feed' | 'amarket' | 'query' | 'worker-job' | 'local'
  mode: 'FIXTURE' | 'LIVE' | 'PARTIAL' | 'STALE' | 'SNAPSHOT'
}
/** User-facing lane provenance; FIXTURE is explicit about synthetic/generated values. */
export type PanelSourceLabel = 'SYNTHETIC FIXTURE' | 'LIVE' | 'PARTIAL' | 'STALE' | 'SNAPSHOT'

export function panelSourceLabel(mode: PanelLane['mode']): PanelSourceLabel {
  return mode === 'FIXTURE' ? 'SYNTHETIC FIXTURE' : mode
}

export type PanelMeta = {
  label: string
  icon: string
  w: number
  h: number
  minW: number
  minH: number
  lane: PanelLane
}

// 设置 schema：spec 里声明的少量可调参数，通用设置抽屉自动渲染。本片全部面板 settings 一律空数组。
export type FieldSpec = {
  key: string
  label: string
  kind: 'boolean' | 'select' | 'number'
  default: boolean | string | number
  options?: { value: string; label: string }[]
}

// 面板清单（PanelSpec）：面板文件的自描述契约，注册表从 spec 数组推导 type union / META / 命令映射 / 渲染查找。
export type PanelSpec<Type extends string = string> = {
  type: Type
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  component: ComponentType<any>
  meta: PanelMeta
  // 命令行 & 命令面板搜索可用的别名（大写），如 ['OB', 'DOM', 'DEPTH']
  commands: readonly string[]
  // 是否随全局选中标的（联动组）驱动；true = quote-bound 面板
  quoteBound: boolean
  // 是否允许同类型多实例（预留，本片行为不变：addPanel/togglePanel 仍按 type 去重）
  multiInstance: boolean
  settings: readonly FieldSpec[]
  // 自定义设置 UI 逃生舱槽位：v1 不实现，仅占位类型
  SettingsComponent?: ComponentType<{ config: Record<string, unknown>; onChange: (next: Record<string, unknown>) => void }>
}
