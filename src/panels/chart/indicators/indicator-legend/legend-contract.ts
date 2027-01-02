// SPDX-License-Identifier: AGPL-3.0-only
// 指标图例（主图与副图左上角的指标行、比较品种行）的数据契约：组件只认这几个类型，不读面板上下文；
// 图表里由 ../indicator-rows.ts 从图层与读数填，组件工作台用模拟行情算出的读数填。
import type { Venue } from '@katanaview/market/catalog'
import type { AgentOrigin } from '../../../kit/types'
import type { LayerValues } from '../../hud/readout'

export type IndicatorRowModel = {
  id: string
  /** 短名 + 参数（状态栏设置决定写不写名字、参数）。 */
  title: string
  /** 悬停在名字上的全名。 */
  fullName: string | undefined
  hidden: boolean
  /** 「指标背景」开着时的底色。 */
  background: string | null
  values: LayerValues
  /** 状态栏设置里「指标值」开着；关了只留名字，原因照写。 */
  showValues: boolean
  /** Agent 加的或改过、还没人核对的：名字后面一枚「Agent · 未核对」。 */
  agent: AgentOrigin | null
  /** 自己写的脚本：脚本库里的编号，行上多一个「打开代码」。 */
  scriptId?: string
}

export type CompareRowModel = {
  id: string
  code: string
  venue: Venue | null
  color: string | undefined
  hidden: boolean
  /** 十字线那根的收盘价（已按品种的小数位写好）；有 note 时不写。 */
  value: string | null
  /** 接不上、出错、没数据、加载中的原因。 */
  note: string | undefined
  agent: AgentOrigin | null
}

export type LegendRowActions = {
  onSettings: (id: string) => void
  onToggle: (id: string, hidden: boolean) => void
  onRemove: (id: string) => void
  onCode: (id: string, scriptId: string) => void
  onVerify: (id: string) => void
}
