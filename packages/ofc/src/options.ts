// @katana/ofc options —— 引擎「手感」参数的包内默认值。
// 迁移前这些魔法数字全部改读宿主应用的 lib/interactionTokens.ts（issue #10 P0.5 §2 的收口成果）；
// 包本身不认识 interactionTokens（那是宿主应用的概念），所以把当时的具体取值原样复制为
// OFC_DEFAULT_OPTIONS——出厂行为与迁移前逐字节一致。宿主若想让 interactionTokens 继续做
// "唯一真源"，在构造引擎时把 token 值铺进 Partial<OfcOptions> 覆盖即可（见 createOrderflowChart 用法）。
//
// bubbleMinSize / bubblesPerBar 历史上是"实例可覆盖参数"（而非模块级常量）——
// 出厂默认取值与其余 token 同源，setOptions()/构造参数允许运行期按实例覆盖
// （对应宿主同类型两个 OFC 面板互不干扰地设置不同气泡阈值的场景）。

import type { ClusterKind, ClusterScaling } from './types'
import type { ImbalanceMethod } from './imbalance'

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
  /** 足迹格每格合并的 tick 数（tick 聚合）。1 = 原始档位；>1 按 span=tick*N 合并相邻档。
   *  只影响单元格内容，价格轴/十字光标仍按原始 tick 定标。 */
  footprintPriceGrouping: number
  /** 是否绘制失衡圆点（Phase 1.2），默认开启以对齐参考行为 */
  showImbalance: boolean
  /** 失衡判定方法：diagonal（对角线，ATAS 经典）| horizontal（同档 bid vs ask） */
  imbalanceMethod: ImbalanceMethod
  /** 失衡阈值比例：某档量 ≥ 对侧量 × ratio 视为失衡 */
  imbalanceRatio: number
  /** 连续失衡叠加所需的最小连续档数 */
  stackedImbalanceMinCount: number
  /** 失衡圆点距最新 bar 的最大 bar 数窗口（0 = 仅最新 bar） */
  imbalanceMaxAge: number
  /** 是否显示右侧 VRPOC 量分布侧栏（Phase 1.3），默认开启以对齐参考行为 */
  showVolumeProfile: boolean
  /** 量分布侧栏最大像素宽度（量柱横向延伸的最大长度，叠在绘图区右缘，不缩绘图区） */
  volumeProfileWidth: number
  /** 订单簿热图色系（Phase 1.4）：'rg'=涨跌双色（bid 主升/ask 主跌，对齐宿主经典带）,
   *  'by'=蓝黄双色,'mono'=单色密度。色相在本包内固定（引擎不读 CSS 变量），
   *  宿主若要接 CSS 变量可在构造时用 setTheme 后的 theme.up/down 覆盖行为。 */
  heatmapColorScheme: 'rg' | 'by' | 'mono'
  /** 热图强度归一化模式（Phase 1.4）：'adaptive'=滚动分位数（抗单面大墙污染全局），
   *  'max'=滚动最大值。默认值镜像 lib/interactionTokens.ts 的 heatmapIntensityMode 语义。 */
  heatmapIntensityMode: 'adaptive' | 'max'
  /** adaptive 模式的归一化分位数（0..1），镜像 token colorIntensity.heatmapIntensityPercentile */
  heatmapIntensityPercentile: number
  /** 热图单元格 alpha 下限（强度 0 恒不画，避免给空白格上底色） */
  heatmapAlphaMin: number
  /** 热图单元格 alpha 上限（最热格子的最高透明度） */
  heatmapAlphaMax: number
  /** 热图列衰减系数（0..1，=1 不衰减）。镜像 token heatmapColumnDecay=0.998：
   *  0.998^n，满窗最老一列衰减到 ~30% 亮度，历史可读但不与新列争焦点 */
  heatmapColumnDecay: number
  /** 挂单墙渲染上限：pushWalls 后每帧只画 size 最大的前 N 个墙 */
  wallsMax: number
  /** 绘图工具（Phase 4.1）默认线宽；仅作用于 drawing 层，不影响既有渲染 */
  drawingLineWidth: number
  /** 绘图工具（Phase 4.1）默认标记尺寸（px）；仅作用于 drawing 层 */
  drawingMarkerSize: number
  /** 绘图工具（Phase 4.1）默认颜色；缺省走主题 accent（setTheme 色板），不参与既有渲染 */
  drawingColor?: string
  /** 全局保留的近期大单气泡数上限（滚动窗口）；printsCap 派生为 maxTickBubbles - 30
   *  （90 = 迁移前既有的更保守历史值，保持这个派生关系不变运行时行为） */
  maxTickBubbles: number
  /** 大单气泡触发阈值（手数） */
  bubbleMinSize: number
  /** 每根 bar 最多画的气泡数 */
  bubblesPerBar: number
  /** Footprint 聚类模式（Phase T1）：bidAsk=双边买卖量（默认）/ volume=总量 / delta=差值 / table=四列混合 */
  clusterKind: ClusterKind
  /** Cluster 强度缩放策略（Phase T1）：visibleRange=全局最大归一化 / datapoint=单根 bar 最大归一化 / hybrid=加权混合 */
  clusterScaling: ClusterScaling
  /** Naked POC 判断：POC 被后续 bar 覆盖时标记为 Filled（默认关闭） */
  showNakedPoc: boolean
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
  footprintPriceGrouping: 1,
  showImbalance: true,
  imbalanceMethod: 'diagonal',
  imbalanceRatio: 3.0,
  stackedImbalanceMinCount: 3,
  imbalanceMaxAge: 100,
  showVolumeProfile: true,
  volumeProfileWidth: 120,
  heatmapColorScheme: 'rg',
  heatmapIntensityMode: 'adaptive',
  heatmapIntensityPercentile: 0.99,
  heatmapAlphaMin: 0.08,
  heatmapAlphaMax: 0.78,
  heatmapColumnDecay: 0.998,
  wallsMax: 6,
  drawingLineWidth: 1.5,
  drawingMarkerSize: 6,
  maxTickBubbles: 120,
  bubbleMinSize: 300,
  bubblesPerBar: 3,
  clusterKind: 'bidAsk',
  clusterScaling: 'visibleRange',
  showNakedPoc: false,
  telemetryLabel: 'orderflowchart',
  emptyText: '等待数据…',
}

/** 合并出完整 OfcOptions：未传的字段落回 OFC_DEFAULT_OPTIONS */
export function resolveOptions(partial?: Partial<OfcOptions>): OfcOptions {
  return { ...OFC_DEFAULT_OPTIONS, ...partial }
}
