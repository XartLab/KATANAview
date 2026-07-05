// OFC（订单流图 OrderflowChartEngine）设置 schema —— issue #8 第二个试点面板。
// 把 engine.ts 里原本硬编码的模块级常量 BUBBLE_MIN_SIZE / BUBBLES_PER_BAR
// （均来自 interactionTokens.visibility 全局 token）改造成"实例可覆盖"的参数：
// FieldSpec.default 取 token 现值，用户在设置抽屉里改动后经 PanelInstance.config 持久化，
// 同类型两个 OFC 实例可各自覆盖，互不影响（对齐 issue #8 端到端演示：气泡阈值 300 vs 600）。
//
// 铁律对齐 lib/interactionTokens.ts 顶部注释：token = 全局专业默认值，config = 用户按面板覆盖值。
// engine.ts 本体保持只读——本文件只新增"读 config 合成 engine 选项"的纯函数，
// 不改变 engine 内部常量的默认取值来源（仍是 INTERACTION_TOKENS），只是新增一层可覆盖入口。

import { INTERACTION_TOKENS } from './interactionTokens'
import type { FieldSpec } from './panel-spec'

/** OFC 引擎可由实例 config 覆盖的两项参数——其余渲染层常量（bar 宽度范围/轴尺寸等）不参与本片试点范围 */
export type OrderflowChartSettings = {
  /** 大单气泡触发阈值（手数）——低于此值的成交不画气泡，对应 engine.ts BUBBLE_MIN_SIZE */
  largeTradeMinNotional: number
  /** 每根 bar 最多画的气泡数（取最大者）——对应 engine.ts BUBBLES_PER_BAR */
  maxBubblesPerBar: number
}

/** 出厂默认 OrderflowChartSettings：两项默认值均取自 interactionTokens.visibility（与 engine.ts 模块常量同源） */
export function defaultOrderflowChartSettings(): OrderflowChartSettings {
  return {
    largeTradeMinNotional: INTERACTION_TOKENS.visibility.largeTradeMinNotional,
    maxBubblesPerBar: INTERACTION_TOKENS.visibility.maxBubblesPerBar,
  }
}

/**
 * config 落盘值 → OrderflowChartSettings，缺字段/非法类型落回默认值（纯函数，供设置抽屉与面板组件
 * 共用，亦供本文件单测独立验证——不依赖 React/canvas）。
 */
export function readOrderflowChartSettings(
  config: Record<string, unknown> | undefined,
): OrderflowChartSettings {
  const base = defaultOrderflowChartSettings()
  if (!config) return base
  const c = config as Partial<OrderflowChartSettings>
  return {
    largeTradeMinNotional:
      typeof c.largeTradeMinNotional === 'number' && Number.isFinite(c.largeTradeMinNotional) && c.largeTradeMinNotional >= 0
        ? c.largeTradeMinNotional
        : base.largeTradeMinNotional,
    maxBubblesPerBar:
      typeof c.maxBubblesPerBar === 'number' && Number.isFinite(c.maxBubblesPerBar) && c.maxBubblesPerBar >= 1
        ? Math.floor(c.maxBubblesPerBar)
        : base.maxBubblesPerBar,
  }
}

// 设置抽屉 FieldSpec schema（issue #8 契约，FieldSpecForm 通用渲染器消费）——
// 非空 settings 数组是 panel-registry.tsx withSettingsProps() 判断"该面板需要 config/onConfigChange
// prop"的唯一信号（见 footprint.tsx / order-book.tsx 同款用法）。
export const ORDERFLOW_CHART_FIELD_SPECS: FieldSpec[] = [
  {
    key: 'largeTradeMinNotional',
    label: '大单气泡阈值（手数）',
    kind: 'number',
    default: INTERACTION_TOKENS.visibility.largeTradeMinNotional,
  },
  {
    key: 'maxBubblesPerBar',
    label: '每根 bar 最多气泡数',
    kind: 'number',
    default: INTERACTION_TOKENS.visibility.maxBubblesPerBar,
  },
]
