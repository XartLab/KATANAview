// @katana/ofc options —— 引擎「手感」参数的包内默认值。
// 迁移前这些魔法数字全部改读宿主应用的 lib/interactionTokens.ts（issue #10 P0.5 §2 的收口成果）；
// 包本身不认识 interactionTokens（那是宿主应用的概念），所以把当时的具体取值原样复制为
// OFC_DEFAULT_OPTIONS——出厂行为与迁移前逐字节一致。宿主若想让 interactionTokens 继续做
// "唯一真源"，在构造引擎时把 token 值铺进 Partial<OfcOptions> 覆盖即可（见 createOrderflowChart 用法）。
//
// bubbleMinSize / bubblesPerBar 历史上是"实例可覆盖参数"（而非模块级常量）——
// 出厂默认取值与其余 token 同源，setOptions()/构造参数允许运行期按实例覆盖
// （对应宿主同类型两个 OFC 面板互不干扰地设置不同气泡阈值的场景）。

export type OfcOptions = {
  /** 单根 bar 的最小/最大宽度（px） */
  barWidthMin: number
  barWidthMax: number
  /** 默认 bar 宽度（px） */
  barWidthDefault: number
  /** 价格轴/时间轴的像素宽高 */
  axisWidth: number
  axisHeight: number
  /** 显示足迹格内 bid|ask 数字所需的最小 bar 宽度（px） */
  footprintTextMinBarWidth: number
  /** 全局保留的近期大单气泡数上限（滚动窗口）；printsCap 派生为 maxTickBubbles - 30
   *  （90 = 迁移前既有的更保守历史值，保持这个派生关系不变运行时行为） */
  maxTickBubbles: number
  /** 大单气泡触发阈值（手数） */
  bubbleMinSize: number
  /** 每根 bar 最多画的气泡数 */
  bubblesPerBar: number
  /** 渲染器上报遥测时使用的 panelType 标签 */
  telemetryLabel: string
  /** 无数据时画布左上角提示文案——通用默认是"等待数据…"，宿主可注入自己的领域文案 */
  emptyText: string
}

export const OFC_DEFAULT_OPTIONS: OfcOptions = {
  barWidthMin: 6,
  barWidthMax: 48,
  barWidthDefault: 22,
  axisWidth: 64,
  axisHeight: 20,
  footprintTextMinBarWidth: 26,
  maxTickBubbles: 120,
  bubbleMinSize: 300,
  bubblesPerBar: 3,
  telemetryLabel: 'orderflowchart',
  emptyText: '等待数据…',
}

/** 合并出完整 OfcOptions：未传的字段落回 OFC_DEFAULT_OPTIONS */
export function resolveOptions(partial?: Partial<OfcOptions>): OfcOptions {
  return { ...OFC_DEFAULT_OPTIONS, ...partial }
}
