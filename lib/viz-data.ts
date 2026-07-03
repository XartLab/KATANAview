// 图表库（Viz Gallery）确定性假数据
// 全部经 mulberry32(hashSeed(...)) 生成：SSR 与客户端首次渲染一致，
// 模块级无 Math.random() / Date.now()。
// 数据形状对齐 OpenTerminalUI screener viz 组件的 props。

import { INITIAL_QUOTES, hashSeed, mulberry32, type Quote } from './market-data'

/* ---------- 类型 ---------- */

export type BoxPlotItem = {
  label: string
  min: number
  q1: number
  q2: number
  q3: number
  max: number
}

export type BubblePoint = { label: string; x: number; y: number; size: number }

export type CandleGalleryItem = {
  label: string
  name: string
  open: number
  high: number
  low: number
  close: number
}

export type ComparisonRow = {
  label: string
  /** 0-100 归一化条宽 */
  left: number
  right: number
  /** 真实百分比数值（展示用） */
  leftValue: number
  rightValue: number
}

export type HistogramBin = { bin: number; count: number }

export type GaugeData = { label: string; value: number; min: number; max: number }

export type HeatmapCell = { row: string; col: string; value: number }

export type RRGPoint = {
  label: string
  /** 相对基准的百分比偏移（-45 ~ 45），直接用作象限图定位 */
  x: number
  y: number
  trail: Array<{ x: number; y: number }>
}

export type RadarAxis = { axis: string; value: number }

export type ScatterPoint = { label: string; x: number; y: number }

export type ScorecardData = { labels: string[]; components: number[] }

export type TreemapLeaf = { name: string; symbol: string; size: number; changePct: number }
export type TreemapSector = { name: string; children: TreemapLeaf[] }

export type StackedAreaRow = Record<string, number | string>

/* ---------- 板块映射 ---------- */

const SECTOR_OF: Record<string, string> = {
  AAPL: '科技',
  MSFT: '科技',
  NVDA: '半导体',
  AMZN: '互联网',
  META: '互联网',
  GOOGL: '互联网',
  '0700.HK': '互联网',
  '9988.HK': '互联网',
  TSLA: '汽车',
  JPM: '金融',
  '600519.SS': '消费',
  '300750.SZ': '新能源',
}

export const VIZ_SECTORS = ['科技', '半导体', '互联网', '汽车', '金融', '消费', '新能源']

const shortSymbol = (s: string) => s.replace(/\..+$/, '')

const quoteChangePct = (q: Quote) => +(((q.price - q.prevClose) / q.prevClose) * 100).toFixed(2)

/* ---------- 每标的确定性"基本面" ---------- */

export type Fundamentals = {
  /** 市盈率 */
  pe: number
  /** 净资产收益率 % */
  roe: number
  /** 营收增速 % */
  revGrowth: number
  /** 利润增速 % */
  profitGrowth: number
  /** 伪市值（亿美元） */
  mktCap: number
}

export function getFundamentals(symbol: string): Fundamentals {
  const rand = mulberry32(hashSeed('viz:fund:' + symbol))
  return {
    pe: +(8 + rand() * 45).toFixed(1),
    roe: +(4 + rand() * 28).toFixed(1),
    revGrowth: +(-8 + rand() * 40).toFixed(1),
    profitGrowth: +(-12 + rand() * 55).toFixed(1),
    mktCap: Math.round(300 + rand() * 2700),
  }
}

/* ---------- 各图表数据生成器 ---------- */

/** 箱线图：每个标的月度收益率(%)分布五数概括 */
export function getBoxPlotData(): BoxPlotItem[] {
  return INITIAL_QUOTES.slice(0, 8).map((q) => {
    const rand = mulberry32(hashSeed('viz:box:' + q.symbol))
    const samples: number[] = []
    for (let i = 0; i < 36; i++) samples.push((rand() - 0.48) * 16)
    samples.sort((a, b) => a - b)
    const at = (p: number) => samples[Math.min(samples.length - 1, Math.floor(p * samples.length))]
    return {
      label: `${shortSymbol(q.symbol)} ${q.name}`,
      min: +samples[0].toFixed(1),
      q1: +at(0.25).toFixed(1),
      q2: +at(0.5).toFixed(1),
      q3: +at(0.75).toFixed(1),
      max: +samples[samples.length - 1].toFixed(1),
    }
  })
}

/** 气泡图：x=市盈率 y=营收增速 size=伪市值 */
export function getBubbleData(): BubblePoint[] {
  return INITIAL_QUOTES.map((q) => {
    const f = getFundamentals(q.symbol)
    return { label: q.name, x: f.pe, y: f.revGrowth, size: f.mktCap }
  })
}

/** K线画廊：直接取自 INITIAL_QUOTES 的当日 OHLC（本身即确定性数据） */
export function getCandleGalleryData(): CandleGalleryItem[] {
  return INITIAL_QUOTES.slice(0, 8).map((q) => ({
    label: shortSymbol(q.symbol),
    name: q.name,
    open: q.open,
    high: q.high,
    low: q.low,
    close: q.price,
  }))
}

/** 对比条形：营收增速 vs 利润增速（真实值 + 0-100 归一化条宽） */
export function getComparisonBarsData(): ComparisonRow[] {
  const norm = (v: number, lo: number, hi: number) =>
    Math.round(Math.max(3, Math.min(100, ((v - lo) / (hi - lo)) * 100)))
  return INITIAL_QUOTES.map((q) => {
    const f = getFundamentals(q.symbol)
    return {
      label: q.name,
      left: norm(f.revGrowth, -10, 35),
      right: norm(f.profitGrowth, -15, 48),
      leftValue: f.revGrowth,
      rightValue: f.profitGrowth,
    }
  })
}

/** 分布直方图：日收益率(%)分布，近似正态 + 轻微右偏 */
export const HISTOGRAM_THRESHOLD = 0

export function getHistogramData(): HistogramBin[] {
  const rand = mulberry32(hashSeed('viz:hist'))
  const bins: HistogramBin[] = []
  for (let i = 0; i <= 20; i++) {
    const bin = +(-5 + i * 0.5).toFixed(1)
    const base = Math.exp(-((bin - 0.3) ** 2) / 3.2) * 96
    bins.push({ bin, count: Math.max(0, Math.round(base * (0.7 + rand() * 0.6))) })
  }
  return bins
}

/** 仪表盘：市场情绪（恐惧/贪婪）指数 0-100 */
export function getGaugeData(): GaugeData {
  const rand = mulberry32(hashSeed('viz:gauge'))
  return {
    label: '市场情绪 · 恐惧/贪婪指数',
    value: +(30 + rand() * 55).toFixed(1),
    min: 0,
    max: 100,
  }
}

/** 热力格：板块 × 区间涨跌幅(%)，区间越长波动越大 */
export const HEATMAP_COLS = ['今日', '1周', '1月', '3月', '今年']
const HEAT_SCALE = [3, 5, 8, 12, 24]

export function getHeatmapGridData(): HeatmapCell[] {
  const cells: HeatmapCell[] = []
  for (const sector of VIZ_SECTORS) {
    const rand = mulberry32(hashSeed('viz:heat:' + sector))
    HEATMAP_COLS.forEach((col, i) => {
      cells.push({ row: sector, col, value: +((rand() - 0.45) * 2 * HEAT_SCALE[i]).toFixed(1) })
    })
  }
  return cells
}

/** RRG 轮动象限：板块相对强度(x) / 动量(y) + 历史轨迹 */
export function getRRGData(): RRGPoint[] {
  const clampP = (v: number) => Math.max(-42, Math.min(42, v))
  return VIZ_SECTORS.map((sector) => {
    const rand = mulberry32(hashSeed('viz:rrg:' + sector))
    let x = (rand() - 0.5) * 56
    let y = (rand() - 0.5) * 56
    const pts: Array<{ x: number; y: number }> = []
    for (let i = 0; i < 6; i++) {
      x = clampP(x + (rand() - 0.5) * 14)
      y = clampP(y + (rand() - 0.5) * 14)
      pts.push({ x: +x.toFixed(1), y: +y.toFixed(1) })
    }
    const head = pts[pts.length - 1]
    return { label: sector, x: head.x, y: head.y, trail: pts.slice(0, -1) }
  })
}

/** 雷达记分卡：组合六因子得分（0-100） */
export const RADAR_AXES = ['价值', '成长', '质量', '动量', '情绪', '安全边际']

export function getRadarData(): RadarAxis[] {
  const rand = mulberry32(hashSeed('viz:radar'))
  return RADAR_AXES.map((axis) => ({ axis, value: Math.round(35 + rand() * 55) }))
}

/** 散点图：x=市盈率 y=ROE */
export function getScatterData(): ScatterPoint[] {
  return INITIAL_QUOTES.map((q) => {
    const f = getFundamentals(q.symbol)
    return { label: q.name, x: f.pe, y: f.roe }
  })
}

/** 记分卡格：因子筛选规则通过/未达 */
const SCORECARD_RULES = [
  'ROE > 15%',
  '营收增速 > 20%',
  '毛利率 > 40%',
  '负债率 < 50%',
  '经营现金流为正',
  'PE < 30',
  '动量强于大盘',
  '机构持仓上升',
  '股息连续增长',
]

export function getScorecardData(): ScorecardData {
  const rand = mulberry32(hashSeed('viz:score'))
  return {
    labels: [...SCORECARD_RULES],
    components: SCORECARD_RULES.map(() => (rand() > 0.35 ? 1 : 0)),
  }
}

/** 板块树图：板块 → 成分股，面积=伪市值，颜色=当日涨跌幅 */
export function getTreemapData(): TreemapSector[] {
  const bySector = new Map<string, TreemapLeaf[]>()
  for (const q of INITIAL_QUOTES) {
    const sector = SECTOR_OF[q.symbol] ?? '其他'
    const leaf: TreemapLeaf = {
      name: shortSymbol(q.symbol),
      symbol: q.symbol,
      size: getFundamentals(q.symbol).mktCap,
      changePct: quoteChangePct(q),
    }
    const list = bySector.get(sector)
    if (list) list.push(leaf)
    else bySector.set(sector, [leaf])
  }
  return VIZ_SECTORS.filter((s) => bySector.has(s)).map((s) => ({
    name: s,
    children: bySector.get(s) ?? [],
  }))
}

/** 堆叠面积图：组合板块仓位占比(%)按月演化，每月合计 100 */
export const STACKED_AREA_KEYS = ['科技', '互联网', '金融', '消费', '其他']

export function getStackedAreaData(): StackedAreaRow[] {
  const rand = mulberry32(hashSeed('viz:area'))
  let weights = [30, 26, 16, 18, 10]
  const rows: StackedAreaRow[] = []
  for (let m = 1; m <= 12; m++) {
    weights = weights.map((w) => Math.max(4, w * (1 + (rand() - 0.5) * 0.18)))
    const total = weights.reduce((s, w) => s + w, 0)
    const row: StackedAreaRow = { month: `${m}月` }
    STACKED_AREA_KEYS.forEach((k, i) => {
      row[k] = +((weights[i] / total) * 100).toFixed(1)
    })
    rows.push(row)
  }
  return rows
}

/* ---------- 聚合 ---------- */

export function buildVizGalleryData() {
  return {
    box: getBoxPlotData(),
    bubble: getBubbleData(),
    candles: getCandleGalleryData(),
    bars: getComparisonBarsData(),
    histogram: getHistogramData(),
    gauge: getGaugeData(),
    heatmap: getHeatmapGridData(),
    rrg: getRRGData(),
    radar: getRadarData(),
    scatter: getScatterData(),
    scorecard: getScorecardData(),
    treemap: getTreemapData(),
    area: getStackedAreaData(),
  }
}

export type VizGalleryData = ReturnType<typeof buildVizGalleryData>
