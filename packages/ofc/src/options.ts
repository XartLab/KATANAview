// @katana/ofc options —— 引擎「手感」参数的包内默认值。
// 迁移前这些魔法数字全部改读宿主应用的 lib/interactionTokens.ts（issue #10 P0.5 §2 的收口成果）；
// 包本身不认识 interactionTokens（那是宿主应用的概念），所以把当时的具体取值原样复制为
// OFC_DEFAULT_OPTIONS——出厂行为与迁移前逐字节一致。宿主若想让 interactionTokens 继续做
// "唯一真源"，在构造引擎时把 token 值铺进 Partial<OfcOptions> 覆盖即可（见 createOrderflowChart 用法）。
//
// bubbleMinSize / bubblesPerBar 历史上是"实例可覆盖参数"（而非模块级常量）——
// 出厂默认取值与其余 token 同源，setOptions()/构造参数允许运行期按实例覆盖
// （对应宿主同类型两个 OFC 面板互不干扰地设置不同气泡阈值的场景）。
//
// issue #ofc-visual-parity：热力场（持久时间桶场，替代旧的逐 bar 钳制窄条）+ 大单气泡对数半径
// 新增的选项字段，出厂默认全部取自 lib/interactionTokens.ts 的现值（见宿主
// ofcOptionsFromTokens() 的映射；没有对应 token 的字段——heatColumnIntervalMs/intensityMode/
// bubbleRadiusMin/bubbleRadiusMax/bubbleLabelMinRadius/bubbleRadiusBarWidthFactor/
// footprintBackingAlpha/footprintPeakAlpha——直接采用这里的包默认值）。
// F1/F2 视觉走查（同 issue，见 draw() 里对应改动的行内注释）：气泡半径改按 bar 宽度封顶而非绝对
// 像素上限；足迹格数字改用 fmtMagnitude 缩写 + 背景 alpha/峰值 alpha 两段式配色替代单一饱和斜坡。

import type { IntensityMode } from './heatmap'

export type OfcOptions = {
  /** 单根 bar 的最小/最大宽度（px） */
  barWidthMin: number
  barWidthMax: number
  /** 默认 bar 宽度（px） */
  barWidthDefault: number
  /** 价格轴/时间轴的像素宽高 */
  axisWidth: number
  axisHeight: number
  /** 足迹格数字显示门槛的廉价前置筛（真正的显示判定见下方 F2b：实测 measureText 是否放得下，
   *  这个字段只用来在 bar 明显太窄时提前 continue，省掉一次 measureText 调用；不是唯一判据）。 */
  footprintTextMinBarWidth: number
  /** 足迹格"中档密度"层的廉价前置筛（issue #ofc-visual-parity Change 2）——bid|ask 数字网格
   *  因 measureText 实测放不下而被抑制、但 bar 仍宽到能塞下一个数字时，改画这根 bar 的
   *  单一带符号 delta 数字（居中，紧贴 bar 的 low 下方）。同样不是唯一判据，真正的显示门槛
   *  还要过一次 measureText 实测（见 draw() 对应改动）。 */
  footprintDeltaLabelMinBarWidth: number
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

  /** 热力 ring buffer 容量（历史列数上限），对应 interactionTokens visibility.maxHeatmapColumns */
  maxHeatmapColumns: number
  /** 热力时间桶宽度（ms）。0 = 自动：barIntervalMs/8，floor 1000ms（无对应 token，包默认值） */
  heatColumnIntervalMs: number
  /** 热力强度归一化的分位数基准，对应 interactionTokens colorIntensity.heatmapIntensityPercentile */
  heatmapIntensityPercentile: number
  /** 热力列年龄衰减系数（每老一个逻辑下标 alpha 乘一次），对应 colorIntensity.heatmapColumnDecay */
  heatmapColumnDecay: number
  /** 热力 alpha 下限，对应 colorIntensity.heatmapAlphaMin */
  heatmapAlphaMin: number
  /** 热力 alpha 上限，对应 colorIntensity.heatmapAlphaMax */
  heatmapAlphaMax: number
  /** 强度归一化模式（自适应分位数 / 滚动最大值），无对应 token，包默认值 'adaptive' */
  intensityMode: IntensityMode

  /** 大单气泡对数半径映射的下限/上限（px），无对应 token，包默认值 */
  bubbleRadiusMin: number
  bubbleRadiusMax: number
  /** 气泡半径达到此值才画中心数量级标签，无对应 token，包默认值 */
  bubbleLabelMinRadius: number
  /** 大单气泡填充/描边透明度，对应 colorIntensity.bubbleFillAlpha / bubbleStrokeAlpha */
  bubbleFillAlpha: number
  bubbleStrokeAlpha: number
  /** 气泡半径相对当前 bar 宽度的封顶系数——真正生效的上限是
   *  min(bubbleRadiusMax, barW * bubbleRadiusBarWidthFactor)，参照系是"气泡比 bar 宽多少倍"
   *  而非绝对像素，避免窄 bar 下气泡互相覆盖、糊掉足迹/热力（issue #ofc-visual-parity F1）。
   *  无对应 token，包默认值。 */
  bubbleRadiusBarWidthFactor: number
  /** 足迹格背景恒定 alpha（issue #ofc-visual-parity F2）——每一档都画这个底色,
   *  让"安静"的档位读起来是淡淡的底纹而不是空白,同时不与 POC 附近的高亮争夺注意力。
   *  无对应 token，包默认值。 */
  footprintBackingAlpha: number
  /** 足迹格随成交量份额叠加的峰值 alpha 上限（issue #ofc-visual-parity F2，round 2 修正）——
   *  份额分母是"当前可见窗口内所有 bar 的最大单档量"（每帧算一次），不是各 bar 自己的
   *  pocVolume：分母若取 bar 自己的 POC，同一根 bar 内多数档位天然都离 POC 不远，
   *  share 普遍偏高、谁都不会真正"安静"下去；换成全窗口共享分母后，量小的 bar 里
   *  即便是它自己的 POC 档，跟别的 bar 的真高峰比起来也可能只是"小热点"，读起来才有反差。
   *  份额经 share**1.6 超线性曲线整形后乘这个系数叠加到 footprintBackingAlpha 上。
   *  无对应 token，包默认值。 */
  footprintPeakAlpha: number
}

export const OFC_DEFAULT_OPTIONS: OfcOptions = {
  barWidthMin: 6,
  barWidthMax: 120,
  barWidthDefault: 56,
  axisWidth: 64,
  axisHeight: 20,
  footprintTextMinBarWidth: 26,
  footprintDeltaLabelMinBarWidth: 14,
  maxTickBubbles: 120,
  bubbleMinSize: 300,
  bubblesPerBar: 3,
  telemetryLabel: 'orderflowchart',
  emptyText: '等待数据…',

  maxHeatmapColumns: 600,
  heatColumnIntervalMs: 0,
  heatmapIntensityPercentile: 0.99,
  heatmapColumnDecay: 0.998,
  heatmapAlphaMin: 0.08,
  heatmapAlphaMax: 0.78,
  intensityMode: 'adaptive',

  bubbleRadiusMin: 4,
  bubbleRadiusMax: 44,
  bubbleLabelMinRadius: 14,
  bubbleFillAlpha: 0.28,
  bubbleStrokeAlpha: 0.8,
  bubbleRadiusBarWidthFactor: 1.1,
  footprintBackingAlpha: 0.1,
  footprintPeakAlpha: 0.55,
}

/** 合并出完整 OfcOptions：未传的字段落回 OFC_DEFAULT_OPTIONS */
export function resolveOptions(partial?: Partial<OfcOptions>): OfcOptions {
  return { ...OFC_DEFAULT_OPTIONS, ...partial }
}
