// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, StudyLabelId, StudyMarket } from '../model/types'

// 指标定义照 Vela / TradingView 的做法：一个指标 = 输入参数表 + 纯函数 compute(K 线, 参数) → 线 / 柱 / 填充带 / 水平线。
// 输出按 K 线下标对齐，null 表示这一根没有值。overlay 的画在主图，否则各自一个副图。

export type Source = 'close' | 'open' | 'high' | 'low' | 'hl2' | 'hlc3' | 'ohlc4'

export const SOURCES: readonly (readonly [Source, string])[] = [
  ['close', 'Close'],
  ['open', 'Open'],
  ['high', 'High'],
  ['low', 'Low'],
  ['hl2', 'HL2'],
  ['hlc3', 'HLC3'],
  ['ohlc4', 'OHLC4'],
]

/** legend：图例上要不要写这个参数的值（照 Pine 的 display.status_line）；默认写，样式、过滤一类的显示设置设成 false。 */
type InputBase = { key: string; label: string; legend?: boolean }

export type StudyInput =
  | (InputBase & {
      type: 'int' | 'float'
      default: number
      min: number
      max: number
      step?: number
      /** 0 在这个参数里的意思（#1132）：auto 自动、unlimited 不限。图例上 0 写成这个词，不写「0」。 */
      zero?: 'auto' | 'unlimited'
    })
  | (InputBase & { type: 'source'; default: Source })
  | (InputBase & { type: 'bool'; default: boolean })
  | (InputBase & { type: 'enum'; default: string; options: readonly (readonly [string, string])[] })
  /** 颜色（照 Pine 的 input.color）：十六进制（#rgb、#rrggbb、#rrggbbaa），不合规的按默认；图例上不写。 */
  | (InputBase & { type: 'color'; default: string })
  /** 表格行的先后（逗号分开的行键）：在图上拖行名改（见 StudyTable.order），参数窗里不出现。 */
  | (InputBase & { type: 'order'; default: string })

export type StudyInputs = Record<string, number | string | boolean>

export type Series = (number | null)[]

/** candles、bars：蜡烛与美国线（开高低收在 ohlc 与 values 里），像 ATAS 的 Delta 蜡烛。 */
export type PlotKind = 'line' | 'step' | 'histogram' | 'columns' | 'circles' | 'candles' | 'bars'

export type Plot = {
  key: string
  title: string
  /** title 里随参数变的那些值（顾比均线组的「短期 3」里的 { n: 3 }）：title 已经是写好的英文；宿主翻译这条线的名字时，这些值随 id 一起交给它填占位符。 */
  titleValues?: Readonly<Record<string, string | number>>
  kind: PlotKind
  values: Series
  color: string
  /** 每根单独的颜色（柱状图按正负、涨跌着色；线按每一段的终点着色；蜡烛整根用这个颜色，没给时按收 ≥ 开用涨跌色）。 */
  colors?: (string | null)[]
  /** 蜡烛、美国线的开、高、低（values 是收）；某一根的收是 null 时那根不画。 */
  ohlc?: { open: Series; high: Series; low: Series }
  width?: number
  /** 往右（正）或往左（负）平移几根，一目均衡表的云要画到未来。 */
  offset?: number
  /**
   * 线从这些根起另起一段，不跟前一根连（序号同 values）：按周期清零的线（VWAP 每天重算）在周期之间是断开的，
   * 连起来会在日界画一道竖着的假走势（照 TradingView 内置 VWAP 换锚点时断线，2026-12-05 在多日分时里看到的问题，K16）。
   */
  breaks?: readonly number[]
  /** 非叠加指标里强制画到主图价格轴上的线（Pine 的 force_overlay=true）；叠加指标里忽略。 */
  forceOverlay?: boolean
}

export type Band = { upper: string; lower: string; color: string }
/** fit 为 false 的线不参与副图价格轴的自动缩放：只在数据本身够到那里时才看得见（振幅的跌停到涨停线，不把日常的柱压扁）。 */
export type Level = { value: number; color: string; dashed?: boolean; fit?: boolean }
/** 两条水平线之间的底色（RSI 的 30–70 区间）。 */
export type LevelBand = { from: number; to: number; color: string }

/** 表格副图里一格的数怎么写：成交量类（大数缩写）、百分比、价差（按价格精度）、时刻（时:分:秒）、秒数、笔数。 */
export type TableFormat = 'volume' | 'percent' | 'price' | 'time' | 'seconds' | 'count'

/**
 * 表格副图的一行（照 ATAS Cluster Statistics）：每根柱一格。values 是格子里写的数；weights 定底色的深浅（按这一行里的最大值归一）；
 * tones 定底色：1 用买方色（涨色）、−1 用卖方色（跌色）、0 用中性色。max 是全部柱里 weights 的最大值。
 */
export type TableRow = {
  key: string
  title: string
  values: Series
  weights: Series
  tones: readonly (1 | -1 | 0)[]
  max: number
  format: TableFormat
}

/**
 * 指标画成表格（副图）：每根柱一列、每项统计一行，行高平分副图。scale：深浅按全部柱（all）还是只按看得见的柱（visible）里的最大值；
 * align：格子里的数靠左还是居中；headers：左边的行名一直显示，还是只在指针在这一格时显示。
 */
export type StudyTable = {
  rows: TableRow[]
  scale: 'all' | 'visible'
  align: 'left' | 'center'
  headers: 'always' | 'hover'
  /** 行的先后存在哪个参数里（type 'order'）。给了就能在行名上按住拖动排序，松手时引擎发 StudyInputsEvent。 */
  order?: string
}

/**
 * 水平线（照 ATAS 的 LineTillTouch）：从第 from 根的中线画到第 to 根的中线；to 是 null 时画到图的右边（还没被价格碰到）。width 是 CSS 像素。
 * text 写在线的上方、用线的颜色（照 TradingView 枢轴点的「P (价格)」标签）：textSide 是 left（默认）贴着起点左对齐，right 贴着终点右对齐。
 * dash：虚线（短划）、点线；不给是实线。
 */
export type MarkLine = {
  from: number
  to: number | null
  price: number
  color: string
  width: number
  text?: string
  textSide?: 'left' | 'right'
  dash?: 'dashed' | 'dotted'
  /**
   * 悬停与右键的挂点（同 MarkShape.id）：给了 id（指标内唯一）的线能被指针命中，光标变手指，右键「对这个条件挂告警」用它的价（price）。
   * 线的命中区是线上下各几像素、从起点到终点的一条带；tooltip 是悬停时出的一句话。
   */
  id?: string
  tooltip?: string
}
/**
 * 价位格子（照 ATAS PriceSelectionValue 的 PriceSelectionColor）：第 index 根足迹在 price 那一档的格子涂 color，涂在格子底色之上、
 * 数字之下；只在画成足迹时画（ATAS 的价位选择涂在集群上）。几个最小价位并一行时涂整行，同一行同一边同一种颜色只涂一次。
 * side 是 bid 只涂左半（主动卖那边）、ask 只涂右半。
 */
export type MarkCell = { index: number; price: number; color: string; side?: 'bid' | 'ask' | 'full' }
/**
 * 数框（ATAS 失衡比率在 OnRender 里自己画的框）：第 index 根、price 那一档再往上（正）或往下（负）挪 rows 行，画一格实色的框；
 * 什么图型都画（画成足迹时跟足迹的行对齐，不然一行是一个最小价位），宽是柱间距减缝。text 写在中间（放不下时缩小字，再放不下不写）。
 */
export type MarkBox = { index: number; price: number; color: string; rows?: number; text?: string; textColor?: string }
/**
 * 从最后一根柱往左按固定像素排的格（照 ATAS Spread Volumes 的 OnRender，2026-10-26 读）：第 slot 格（0 起）左沿在最后一根柱的中线
 * 往左 offset + slot × (width + gap) 处，宽 width（CSS 像素）。竖着占 price 那一档（一个最小价位，画成足迹时一行），不到 minHeight 时
 * 往 grow 那边撑到 minHeight：挨着的两档（买一往下、卖一往上）各往外撑，不重叠。格的左右只按先后排，跟哪根柱、什么时间无关。
 * value 按成交量的写法缩写写在中间，放不下就缩小，小到 6px 还放不下不写。
 */
export type MarkSlot = {
  slot: number
  price: number
  color: string
  width: number
  gap: number
  offset: number
  minHeight: number
  grow: 'up' | 'down'
  value: number
  textColor?: string
}
/** 点（ATAS 指标画的圆点、方块）：第 index 根的中线、price 处，再往下挪 offset 像素（负的往上）。size 是直径（CSS 像素）。 */
export type MarkDot = {
  index: number
  price: number
  color: string
  size: number
  offset?: number
  shape?: 'circle' | 'square'
}
/**
 * 气泡（照 ATAS Big Trades；画法跟 Order Flow 图型的大圆是同一个）：第 index 根的中线、price 处画一个直径 size（CSS 像素）的圆，
 * 描一圈背景色；value 按成交量的写法缩写后写在圆里（放不下时不写）。同一份标注里的气泡大的先画，小的叠在上面。
 */
/** shift 为 -1 / 1 时圆心往左 / 右挪半个直径（同一价位的卖、买两个气泡各占 K 线一边，照足迹图卖左买右，不互相盖住）。 */
export type MarkBubble = {
  index: number
  price: number
  color: string
  size: number
  value?: number
  shift?: -1 | 1
  /** 给了 id（指标内唯一）的能被指针命中，悬停或点一下出 tooltip（一行一句，宿主有翻译时换成当前语言）。 */
  id?: string
  tooltip?: readonly MarkText[]
  /** 标的是一格价位（找大单）：画成足迹时不画圆，把这一格框起来，不挡里面的数字；别的图型照画圆。 */
  row?: { low: number; high: number }
}
/**
 * 贴着右边的水平线（照 ATAS MaxLevels）：在 price 处从图的右边往左画 length（CSS 像素），线宽 width；text 与 value（按成交量的写法缩写）
 * 写在线上方、右对齐到离右边 textOffset（再多留 4px）处；axis 为真时价格轴上用 color 标出价格。
 */
export type MarkEdge = {
  price: number
  color: string
  width: number
  length: number
  /** 线上的字的英文默认；给了 textId 的，宿主的 labels 有这个 id 时换成当前语言（见 study-labels 的 localizeOutput）。 */
  text?: string
  /** 线上字的 id（`study.<指标>.text.<键>`），在图表的视图里按当前语言换成 text。 */
  textId?: StudyLabelId
  value?: number
  textColor?: string
  textOffset?: number
  axis?: boolean
}
/**
 * 成交量分布（照 TradingView 的成交量分布、ATAS 的 Volume profile）：画在一个框里，框从第 from 根的左沿到第 to 根的右沿
 * （null 时到图的左边、右边）。每行从 price 起 step 高（行占 [price − tick/2, price + step − tick/2]，跟足迹的行一样），
 * 几段长 values 从锚点（placement 那边的框边）往里依次排，最长的那行占框宽的 width（0.3 是 30%）；价值区里的行用 areaColors，
 * 别的用 colors。POC、价值区的上下沿（price 是那一行的起价）画横贯框的线，extend 的那几条一直画到图的右边。
 */
export type MarkProfile = {
  from: number | null
  to: number | null
  step: number
  tick: number
  rows: { price: number; values: number[] }[]
  colors: string[]
  areaColors: string[]
  width: number
  placement: 'left' | 'right'
  poc: { price: number; color: string; width: number; extend: boolean } | null
  valueArea: { low: number; high: number; color: string | null; extendHigh: boolean; extendLow: boolean } | null
}
/** 一句给人看的字：text 是英文默认；id（`study.<指标>.text.<键>`）有宿主翻译时换成当前语言，values 填进占位符。 */
export type MarkText = { text: string; id?: StudyLabelId; values?: Readonly<Record<string, string | number>> }
/**
 * 形状标注（照 Pine 的 plotshape / plotchar / plotarrow，TradingView 的 K 线形态标签）：画在第 index 根的高点之上（above）、
 * 低点之下（below）或 price 处（price）。label 是带尖角的文字框，尖角指向 K 线；别的形状有 text 时字写在形状外侧。
 * 同一根同一边的几个依次往外排。
 */
export type MarkShape = {
  index: number
  position: 'above' | 'below' | 'price'
  price?: number
  shape:
    | 'label'
    | 'triangle-up'
    | 'triangle-down'
    | 'arrow-up'
    | 'arrow-down'
    | 'circle'
    | 'square'
    | 'diamond'
    | 'cross'
    | 'xcross'
  color: string
  text?: string
  textColor?: string
  /**
   * 悬停与右键的挂点：给了 id（指标内唯一）的标注才能悬停出 tooltip、被右键命中；value 是这个标注代表的数（如形态那一根的高低点），
   * 右键「挂告警」用它当价位。tooltip 是悬停时出的一句话（指标自己写好，引擎照画）。
   */
  id?: string
  tooltip?: string
  value?: number
  /** 字与说明的多语言写法：宿主的 labels 有对应 id 时换成当前语言（text、tooltip 是英文默认），见 study-labels 的 localizeOutput。 */
  localized?: { text?: MarkText; tooltip?: readonly MarkText[] }
}
/**
 * 区间框（照 Pine 的 box.new；OpenMarket wrun 的 box()）：从第 from 根的左沿到第 to 根的右沿（to 是 null 时到图的右边）、
 * 价格 top 到 bottom 的矩形。fill 填色、border 描边（borderWidth 是 CSS 像素，默认 1；dashed 画虚线），都没给就只写字。
 * text 写在框里、竖直居中，textAlign 默认居中（左右对齐时离框边 4px）；放不下时缩小字，小到 6px 还放不下就不写。
 */
export type MarkRect = {
  from: number
  to: number | null
  top: number
  bottom: number
  fill?: string
  border?: string
  borderWidth?: number
  dashed?: boolean
  text?: string
  textColor?: string
  textAlign?: 'left' | 'center' | 'right'
  /** 顶边短标签，独立于框高，窄框也能标出正在走的时段。 */
  textTop?: boolean
  textId?: StudyLabelId
  /** 画在 K 线下面（照 TradingView 缺口指标的底色区域）；不给是画在 K 线上面。 */
  below?: boolean
}
/**
 * 线段（照 Pine 的 line.new；OpenMarket wrun 的 segment()）：第 from.index 根的中线、from.price 处到第 to.index 根的中线、to.price 处的直线。
 * width 是 CSS 像素；extend 是 right 时从右边那个点顺着线一直画到图的右边（竖直的线段不延伸）。
 */
export type MarkSegment = {
  from: { index: number; price: number }
  to: { index: number; price: number }
  color: string
  width: number
  dashed?: boolean
  extend?: 'none' | 'right'
}
/**
 * 指标在主图上的标注：水平线、贴着右边的水平线、价位格子、数框、区间框、线段、点、气泡、形状、成交量分布，以及给 K 线涂色（照 ATAS 的 PaintBars，
 * 按序号，null 不涂）。不管指标自己画在哪一格，标注都画在主图上（价格就是主图的价格），不参与价格轴的自动缩放。
 */
export type StudyMarks = {
  lines?: MarkLine[]
  edges?: MarkEdge[]
  cells?: MarkCell[]
  boxes?: MarkBox[]
  slots?: MarkSlot[]
  rects?: MarkRect[]
  segments?: MarkSegment[]
  dots?: MarkDot[]
  bubbles?: MarkBubble[]
  shapes?: MarkShape[]
  profiles?: MarkProfile[]
  barColors?: (string | null)[]
}

/** HUD 读数卡贴在主图的哪个角（照 OpenMarket wrun 的 `render.hud(...)` 锚点、Pine `table.new(position.top_right, …)`）。 */
export type HudAnchor = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
/**
 * 一格读数的颜色，只给意思不给色值（宿主照自己的配色画）：up / down 是涨跌色，accent 是当前关注，warn 是警告，neutral 或不给是正文色。
 * 对应 KATANA LCD 读数窗的几种数值颜色（组件卡 LCDReadout）。
 */
export type HudColor = 'up' | 'down' | 'accent' | 'warn' | 'neutral'
/** HUD 卡里的一格：名称与已经排好的值（指标自己格式化，宿主照写）。 */
export type HudTile = { label: string; text: string; color?: HudColor }
/** 一张 HUD 读数卡（照 OpenMarket wrun 的 HUD：一张卡几格「名称 + 值」）：title 是卡头，不给就不写。 */
export type StudyHud = {
  anchor: HudAnchor
  title?: string
  titleId?: StudyLabelId
  titleValues?: MarkText['values']
  tiles: HudTile[]
}

/**
 * table 给了时这一格画成表格，不画线、不要价格轴的刻度。marks 是画在主图上的标注。
 * backgrounds：按 K 线涂这一格的竖条底色（照 Pine 的 bgcolor），null 不涂。
 * anchors：不画、不进图例的线，只作 bands 的边（Pine 里 display = none 的 plot 拿来 fill）。
 */
export type StudyTextSize = 'auto' | 'tiny' | 'small' | 'normal' | 'large' | 'huge' | number

export type StudyLabelStyle =
  | 'none'
  | 'label_down'
  | 'label_up'
  | 'label_left'
  | 'label_right'
  | 'label_center'
  | 'label_lower_left'
  | 'label_lower_right'
  | 'label_upper_left'
  | 'label_upper_right'
  | 'circle'
  | 'square'
  | 'diamond'
  | 'cross'
  | 'xcross'
  | 'flag'
  | 'triangleup'
  | 'triangledown'
  | 'arrowup'
  | 'arrowdown'
  | 'text_outline'

/** 脚本按 K 线序号和价格放的标签（Pine 的 label.new）：forceOverlay 为真时叠到主图，否则画在指标自己的窗格。 */
export type StudyLabel = {
  id?: string
  index: number
  y?: number | null
  yloc: 'price' | 'abovebar' | 'belowbar'
  text: string
  color?: string | null
  textColor: string
  style: StudyLabelStyle
  size?: StudyTextSize
  textAlign?: 'left' | 'center' | 'right'
  tooltip?: string
  forceOverlay?: boolean
}

export type StudyGridTablePosition =
  | 'top_left'
  | 'top_center'
  | 'top_right'
  | 'middle_left'
  | 'middle_center'
  | 'middle_right'
  | 'bottom_left'
  | 'bottom_center'
  | 'bottom_right'

export type StudyGridTableCell = {
  column: number
  row: number
  text: string
  textColor: string
  backgroundColor?: string | null
  textSize?: StudyTextSize
  columnSpan?: number
  rowSpan?: number
  textHAlign?: 'left' | 'center' | 'right'
  textVAlign?: 'top' | 'center' | 'bottom'
  width?: number
  height?: number
  tooltip?: string
}

/** 脚本按九宫格停靠在窗格内的表格（Pine 的 table.new）：forceOverlay 为真时叠到主图，否则停靠在指标自己的窗格。 */
export type StudyGridTable = {
  id?: string
  position: StudyGridTablePosition
  columns: number
  rows: number
  backgroundColor?: string | null
  borderColor?: string | null
  borderWidth?: number
  frameColor?: string | null
  frameWidth?: number
  cells: StudyGridTableCell[]
  forceOverlay?: boolean
}

export type StudyOutput = {
  plots: Plot[]
  bands: Band[]
  levels: Level[]
  levelBands: LevelBand[]
  backgrounds?: (string | null)[]
  anchors?: Plot[]
  table?: StudyTable
  marks?: StudyMarks
  labels?: StudyLabel[]
  tables?: StudyGridTable[]
  /**
   * HUD 读数卡，按 K 线下标给（null 这一根没有卡）。引擎不画，只经 studyReadout 交给宿主（跟图例同一根：最新一根或指针那根），
   * 宿主在图例层用 DOM 画在主图的 anchor 角上；指标在副图里也一样贴主图。
   */
  hud?: (StudyHud | null)[]
  /**
   * 某一根读数旁边的说明（量比盘中「折算中 · 已过 37 分钟」、非日 K「只在日 K 上算」），按 K 线下标给，null 这一根没有。
   * 引擎不画，经 studyReadout 的 note 交给宿主写在图例里这个指标的值后面。
   */
  notes?: (StudyNote | null)[]
}

/**
 * 读数旁边的一句说明：text 是写好的英文默认；宿主的 labels 有 `study.<指标>.text.<key>` 时换成当前语言，values 填进占位符
 * （同 Plot.titleValues 的做法）。
 */
export type StudyNote = { key: string; text: string; values?: Readonly<Record<string, string | number>> }

export type StudyDef = {
  id: string
  title: string
  /** 图例上的短名。 */
  short: string
  overlay: boolean
  /** 数值小数位；null = 跟价格精度。 */
  precision: number | null
  /** 副图读数与价格轴刻度的数字后面接的单位（振幅的 '%'）；叠加在主图的不接（跟价格同一个轴），导出数据是原值不接。 */
  unit?: string
  /**
   * trades：要从逐笔建的柱（主动买卖、价位明细、柱内 Delta 的高低、最后一笔的时间），宿主据此改从逐笔建柱。
   * 柱上既没有价位明细也没有主动买入量时，画线的指标不出图，读数里报 missing。
   * 要不要逐笔随参数变时写成函数（如 K 线量过滤按成交量过滤时普通 K 线就够），按解析后的参数答；判断一律经 registry 的 needsTrades。
   */
  needs?: 'trades' | ((inputs: StudyInputs) => 'trades' | undefined)
  /** 画成表格（输出带 table）：副图里没有空地方放图例，宿主把它的图例放进主图的图例。 */
  table?: boolean
  /** visible：按看得见的柱算（StudyEnv.visible，照 TradingView 的可见范围成交量分布），平移缩放后可见范围变了就重算。 */
  range?: 'visible'
  /** minute：结果跟着「现在」变（量比的盘中折算），没有新数据也每分钟重算一次（StudyEnv.now）。 */
  clock?: 'minute'
  /** 这个指标会给的读数说明（StudyOutput.notes）：键与英文默认，宿主据此备好 `study.<id>.text.<键>` 的翻译。 */
  notes?: readonly (readonly [key: string, text: string])[]
  inputs: StudyInput[]
  compute(bars: readonly Bar[], inputs: StudyInputs, env: StudyEnv): StudyOutput
}

/**
 * 指标算的时候知道的图表环境：最小价位（图表的 footprint.tickSize，没给按价格精度；0 是不知道，按相邻的价位算）；
 * visible 是看得见的第一根、最后一根的序号（只给 range 是 visible 的指标，别的是 null）。
 * 以下几项引擎都给，单独调 computeStudy（测试）时可以不给：colors 是图表的涨跌色（跟着宿主「红涨绿跌 / 绿涨红跌」的全局设置走，
 * 决策记录 0019 那一段的涨跌配色），不给按包里的默认；intervalMs、dayBars 同 ChartOptions；market 是品种的交易规则（StudyMarket）；
 * now 是图表的「现在」（毫秒 epoch，回放时是回放时刻）。
 */
export type StudyEnv = {
  tick: number
  visible: { from: number; to: number } | null
  colors?: { up: string; down: string }
  intervalMs?: number | null
  dayBars?: boolean
  market?: StudyMarket | null
  now?: number
}

export const emptyOutput = (): StudyOutput => ({ plots: [], bands: [], levels: [], levelBands: [] })

/** 在图上直接改了指标的参数（拖表格的行名排序）：宿主把 inputs 并进 id 那个指标的参数，再 setStudies。 */
export type StudyInputsEvent = { id: string; inputs: StudyInputs }

/**
 * 图上的一个指标实例：type 是注册表 id，inputs 只需给与默认值不同的项。
 * def 是宿主自己给的指标（不在注册表里，如用户的指标脚本）：给了就用它，type 只当名字；它的 id 变了就重算。
 */
export type StudySpec = { id: string; type: string; inputs?: StudyInputs; visible?: boolean; def?: StudyDef }

/** 某一根上指标各条线的读数（图例用）：text 已按这格的格式排好。 */
export type StudyReadout = {
  id: string
  pane: string
  values: { key: string; title: string; color: string; text: string }[]
  /** 柱上没有这个指标要的主动买卖（数据源没给逐笔、也没给主动买入量），所以没有输出。 */
  missing: 'trades' | null
  /** 这一根的 HUD 读数卡（StudyOutput.hud 的第 index 个）；没有卡、或指标隐藏着（visible: false）是 null。 */
  hud: StudyHud | null
  /** 这一根的说明（StudyOutput.notes，已换成当前语言）；没有、或指标隐藏着是 null。 */
  note: string | null
}

/**
 * 一个指标每条线在每根 K 线上的原值（导出数据用）：values 按主序列的 K 线序号对齐（长度等于 K 线数），没有值是 null；
 * 跟图例读数同一个意思（第 k 根上读这条线第 k − offset 个，一目均衡表的云平移后也对着它显示的那根）。
 * precision 是图例上写这个指标的小数位；图例副图上的大数缩写（K / M / B）在这里不做，值是原值。
 */
export type StudyData = {
  id: string
  /** 'main' 或指标自己的副图 id（跟 StudyReadout 一样）。 */
  pane: string
  precision: number
  plots: { key: string; title: string; values: (number | null)[] }[]
}
