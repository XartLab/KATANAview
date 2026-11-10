// SPDX-License-Identifier: AGPL-3.0-only
import type { Drawing } from '@katanaview/chart'
import type { ComponentType, ReactNode } from 'react'
import type { ReplaySave } from '../../connections/replay'
import type { LinkGroup } from '../../ui/Led'
import type { AlertCondition } from '@katanaview/alerts'
import type { MarketScope, PanelKind } from '../catalog'
import type { AccountChoice } from './position-accounts'
import type { Text } from '../../i18n/text'

// 面板契约：每个面板只声明 schema（设置 / 列 / 工具条）和自己的主体；
// 设置窗、模板九动作、列与工具条定制、右键菜单、空态和 Agent 接口都由 kit 统一提供。

export type SettingValue = string | number | boolean | string[]
export type Settings = Record<string, SettingValue>

/**
 * sync：同一联动组内跟着同步的字段（如周期），由工作区的同步开关决定。group：设置页里的小节名（独立对象页用，如 Footprint 的「显示 / 失衡」）。
 * enum 的 swatches：选项 id → CSS 背景（渐变），下拉里画在名字前面（热力图的色板）。
 */
type FieldBase = {
  key: string
  label: Text
  tab: string
  group?: Text
  tip?: Text
  /** 名称下面一行灰字：只写一句用户用得上的话（长的开发笔记放 tip，悬停才看得到）。 */
  hint?: Text
  sync?: SyncChannel
  /** 这一项的改动不进撤销历史，撤销别的设置时也留眼下的值（浏览位置这类视图状态：帮助面板的文档与章节）。带 sync 的本来就不进。 */
  noHistory?: true
  /** 只在面板品种的数据源声明了这项能力时出现（例：复权，#460）；没有就不在设置页里画它，存着的值也不生效（由面板自己按能力取）。 */
  needs?: 'adjust'
  /**
   * 全局设置：值存在个人偏好里（所有面板共用一个），不存进这个面板的配置；Agent 改不了。设置页照常画它。
   * oneTap 是一键交易；alertOnlyActive、alertAutoHide 是「设置 › 告警」里的两项（图上只画生效的告警线、弹出提示自动收起）。
   */
  pref?: 'oneTap' | 'alertOnlyActive' | 'alertAutoHide'
  /** 这一项的值是写的人自己写的一份定义（分析工具的定义）：Agent 写了它，面板就算 Agent 做的，带「Agent · 未核对」（#712）。 */
  authored?: true
  /** 这一项现在不起作用时返回 true：设置页把它灰掉（值保留，Agent 照样能改）。例：磁吸范围只在磁吸选「弱」时生效。目前数字项与开关项认。 */
  disabledWhen?: (settings: Readonly<Record<string, SettingValue>>) => boolean
  /** 这一项只在当前品种满足条件时显示（设置里的值照样存、Agent 照样能改）：priceLimit 是品种的交易规则设了涨跌幅（A 股），加密货币等没有。 */
  requires?: 'priceLimit'
  /** 这一项现在要不要出现（false 时设置页不画它，值照样存、Agent 照样能改）：图表按图表类型换样式项（线类图的线色只在选线类图时出现）。 */
  visibleWhen?: (settings: Readonly<Record<string, SettingValue>>) => boolean
  /** 设置页里这一行写的名称（一行合了两个字段时，名称不是第一个字段的 label：「实体」而不是「上涨实体」）；控件的无障碍名仍是各字段自己的 label。 */
  rowLabel?: Text
  /** 只用于 color：这个字段（涨色）和 pairedWith 指的字段（跌色）合成一行画两个色块；被指的那个字段自己不再单独占一行。 */
  pairedWith?: string
}
export type FieldSpec =
  | (FieldBase & { type: 'bool'; default: boolean })
  | (FieldBase & {
      type: 'number'
      default: number
      min?: number
      max?: number
      step?: number
      /** 单位（跳、天、%）：描述符按界面语言翻；纯符号可直接写字符串。 */
      unit?: Text
      /** 这个值表示「自动」（内部哨兵，例：-1、0）：设置里写「自动」，不显示这个数。 */
      auto?: number
    })
  | (FieldBase & {
      type: 'enum'
      default: string
      options: readonly (readonly [string, Text])[]
      swatches?: Readonly<Record<string, string>>
      /** 选项之外还认哪些值（例：周期，options 只列预设，任意合法的「单位 + 数字」都行）；设置页的下拉会把当前值补进去。 */
      accepts?: (value: string) => boolean
      /** 选项后面接上台账里的账户（选项的 id 是账户 id）：例「持仓账户」。options 里列固定的前几项（如「自动」）。列哪些见 position-accounts.ts 的 AccountChoice。 */
      accounts?: AccountChoice
    })
  | (FieldBase & {
      type: 'multi'
      default: string[]
      options: readonly (readonly [string, Text])[]
      /** 设置页里画成多选下拉（而不是一排勾选）：empty 是一个都没选时触发器上写的字。选项多、一眼看全更好的（收藏的图型）用勾选。 */
      dropdown?: { empty: Text }
    })
  /** 字符串列表，选项不是固定的（例：收藏的周期，非时间柱的大小是用户填的）：每项要整串匹配 pattern（正则源码），有 valid 的还要过 valid，去重，最多 max 项。 */
  | (FieldBase & {
      type: 'list'
      default: string[]
      pattern: string
      valid?: (entry: string) => boolean
      max?: number
    })
  | (FieldBase & { type: 'text'; default: string; maxLength?: number; placeholder?: Text })
  | (FieldBase & {
      type: 'color'
      default: string
      /** 留空（跟主题）时色块上画的颜色：主题里它实际落到的那个 token（如涨色 `--pnl-up`）。不给就画灰块。 */
      themeVar?: string
    })

export type ColumnSpec = {
  id: string
  /** 列名：静态表里是消息描述符（msg），显示前用 textOf 翻；其余面板仍是中文字符串。 */
  label: Text
  width: number
  align?: 'left' | 'right'
  fixed?: boolean
  visible?: boolean
}
export type ColumnState = { id: string; visible: boolean; width: number }
export type ToolbarState = { hidden: string[]; order: string[] }

/** 图层参数只存与指标默认值不同的项（跟面板设置一样）。 */
export type LayerParams = Record<string, number | string | boolean>

/** 图层的一个参数（由面板按自己的注册表提供，设置窗据此生成控件）。 */
export type LayerInput =
  | { key: string; label: Text; type: 'number'; default: number; min: number; max: number; step: number }
  | { key: string; label: Text; type: 'enum'; default: string; options: readonly (readonly [string, Text])[] }
  | { key: string; label: Text; type: 'bool'; default: boolean }
  | { key: string; label: Text; type: 'color'; default: string }

/**
 * 面板上叠加的对象（图表上的指标实例等）：ref 指向注册表条目。
 * collapsed：副图收成细条（只存 true；没有副图的图层上没有意义）。
 */
/** script：指标脚本图层（ref 为 `script`）的定义文本（声明 + 源码的 JSON，决策记录 0036）。 */
export type Layer = {
  id: string
  ref: string
  hidden: boolean
  collapsed?: boolean
  params?: LayerParams
  script?: string
} & AgentMark

/**
 * 由 Agent 做的东西（#712）：面板、图层、分析工具的定义带上是哪个 Agent、什么时候做或最后改的。
 * 只由控制器在 Agent 的写入里填（Agent 自己交的值不认）；verified 只有人在界面上点「标为已核对」才变 true，Agent 再改就回到 false。
 */
export type AgentOrigin = { kind: 'agent'; agent: string; at: string }
/** 人做的没有这两项；Agent 做的两项都有。 */
export type AgentMark = { origin?: AgentOrigin; verified?: boolean }

/** 存进工作区的面板配置：设置只存与默认值不同的项。 */
export type PanelConfig = {
  settings: Settings
  columns: ColumnState[]
  toolbar: ToolbarState
  layers: Layer[]
  template: string | null
}
export type TemplateSnapshot = Omit<PanelConfig, 'template'>
/** 每种面板一本模板簿（模板九动作在 templates.ts）。 */
export type TemplateBook = { items: Record<string, TemplateSnapshot>; defaultName: string | null }
export type TemplateLibrary = Record<string, TemplateBook>

/**
 * 设置字段的同步通道（决策记录 0030 第 5 条）：带 sync 的字段改了，同组同种类的面板跟着改，各通道受工作区的同名开关管。
 * interval 是周期；sector、tradeDate 是 A 股复盘看板的板块与交易日。
 */
export type SyncChannel = 'interval' | 'sector' | 'tradeDate'
/** 联动组内除品种外还同步什么（OpenMarket Sync）；工作区级开关。 */
export type SyncFlag = SyncChannel | 'crosshair' | 'time'

/**
 * 画图同步（照 TradingView 绘图栏的 Sync drawings，#694）：off 是画图只属于这张图；layout 是同一布局（工作区）里同品种的图共用；
 * global 是所有开了全局同步的布局里同品种的图共用。跟联动组无关（TradingView 也不看组）。
 */
export type DrawingSync = 'off' | 'layout' | 'global'

export type PanelInstance = {
  id: string
  kind: PanelKind
  title?: string
  symbol: string | null
  group: LinkGroup | null
  config: PanelConfig
  /** 图上的绘图，按品种存（照 TradingView 布局里按品种存画图，#694）：换品种换成那个品种的，换回来还在。没画过没有这一项。 */
  drawings?: Record<string, readonly Drawing[]>
} & AgentMark

/** UI 与 Agent 共用的唯一修改通道。 */
export type PanelAction =
  | { type: 'set'; key: string; value: SettingValue }
  | { type: 'rename'; title: string }
  | { type: 'symbol'; symbol: string | null }
  | { type: 'group'; group: LinkGroup | null }
  /**
   * 在图上打开 symbol（自选点一行、热门榜点一行，#1744）：面板在联动组里就是 symbol 动作（组里的图跟着换）；没联动就换这个工作区里
   * 最近聚焦过的图表（只有一张图就是它），一张图都没有失败。最近聚焦过的图表是视图状态，不存档。照 TradingView：点自选里的一行，当前图表换成那个品种
   * （出处：tradingview.com/chart，2026-11-11 实操）。
   */
  | { type: 'openSymbol'; symbol: string }
  /**
   * 把 symbols 作为对比品种加到图上（自选右键的 Add to compare，照 TradingView：加到价格轴是百分比的对比）：落在跟 openSymbol 同样挑的那张图上
   * （图表自己调就是它；联动组里的面板或没联动的面板是最近聚焦过的图表，一张图都没有失败）。已经在图上比较着的、图自己的品种跳过。
   */
  | { type: 'addCompare'; symbols: string[] }
  /**
   * 把这个面板所在联动组里的图表摆到 symbol 的 [from, to] 这一段（毫秒，含头尾；照 TradingView 点交易列表的一笔，主图滚到那一笔）。
   * 图表本身调就是它自己和同组的图；别的面板（日志）调就是同组的图。先用 symbol 动作换品种，这个动作等图换好、数据到了再摆；
   * 没进联动组的非图表面板没有对象，会失败。可见范围是视图状态，不存档。
   */
  | { type: 'showRange'; symbol: string; from: number; to: number; trip?: string }
  /**
   * 拿起一个绘图工具（tool 是绘图工具的 id，null 是放下），跟点绘图栏、按绘图快捷键一样（命令搜索 #697、window.katana 用）。
   * 拿着的工具是视图状态，不存档：宿主经联动通道（link-bus 的 drawingTool）只递给这一个面板。面板认不认得这个工具由 spec.drawingTools 说。
   */
  | { type: 'drawingTool'; tool: string | null }
  | { type: 'column'; id: string; visible?: boolean; width?: number }
  | { type: 'moveColumn'; id: string; to: number }
  | { type: 'tool'; id: string; hidden: boolean }
  | { type: 'moveTool'; id: string; to: number }
  | { type: 'showAllTools' }
  | { type: 'resetTab'; tab: string }
  /** params：只存与默认值不同的项（例：比较图层的品种）。 */
  | { type: 'addLayer'; ref: string; params?: LayerParams; script?: string }
  | { type: 'layer'; id: string; hidden?: boolean; collapsed?: boolean; remove?: boolean; params?: LayerParams }
  /** 图层挪到第 to 位（从 0 数；超出夹到头 / 尾）：副图的先后就是图层的先后。 */
  | { type: 'moveLayer'; id: string; to: number }
  | { type: 'clearLayers' }
  /** 指标模板（#699，存在个人偏好里）：save 把这张图上的指标存成 name，apply 用 name 换掉这张图的指标，delete 删掉 name。 */
  | { type: 'indicatorTemplate'; op: 'save' | 'apply' | 'delete'; name: string }
  | { type: 'sync'; flag: SyncFlag; value: boolean }
  /** 当前工作区的画图同步方式（开同步时把范围内同品种的图的画图合到一起）。 */
  | { type: 'drawingSync'; mode: DrawingSync }
  /** 撤销 / 重做这个面板的上一步（画图、指标、设置的改动；换品种、周期不进历史，#696）。 */
  | { type: 'undo' }
  | { type: 'redo' }
  /** 行情回放的会话（跟着工作区存，#251）：退出回放时存下，null 是清掉（继续了、跳回实时了、开了新的一段）。 */
  | { type: 'replaySession'; session: ReplaySave | null }
  /**
   * 设置窗（#1745，取代 #352 的设置栏）：target 是要看的一页（分类 id、分类里一组的 id、图层 id，空串是第一页）；null 是关。toggle：窗正开着、又落在同一页时关掉（点入口按钮第二次是关闭）。
   * 一次只开一个面板的设置窗：开这个就关掉别的。开关状态不存档（重新打开应用不会自己弹出来）。
   */
  | { type: 'settings'; target: string | null; toggle?: boolean }
  /** 存下一个品种的全部绘图（图上画了、改了、删了时由图表发；空数组是清掉这个品种的）。 */
  | { type: 'drawings'; symbol: string; drawings: readonly Drawing[] }
  | {
      type: 'template'
      /** link：只把这个面板记成在用 name（不改设置）；撤销删除模板时把原来引用它的面板接回去（#724）。 */
      op: 'load' | 'save' | 'add' | 'delete' | 'rename' | 'default' | 'reset' | 'import' | 'link'
      name?: string
      newName?: string
      json?: string
    }

/** id：新加的对象（addLayer 加的图层）的 id，给调用的一方接着打开它的设置。 */
export type ActionResult = { ok: true; message?: string; id?: string } | { ok: false; message: string }

export type PanelContext = {
  instance: PanelInstance
  workspaceId: string
  spec: PanelSpec
  /** 默认值与覆盖项合并后的完整设置。 */
  settings: Settings
  market: MarketScope
  /** 当前工作区的联动同步开关。 */
  sync: Record<SyncFlag, boolean>
  /** 当前工作区的画图同步方式。 */
  drawingSync: DrawingSync
  /** 这个面板能不能撤销、重做（#696）。 */
  history: { undo: boolean; redo: boolean }
  dispatch: (action: PanelAction) => ActionResult
  /** 打开设置窗（已经开着就切到那一页，不会关）：可指定一页（页签 id / 图层 id）。右键菜单、图例的双击这类「去改某一项」用它。 */
  openSettings: (target?: string) => void
  /** 工具条上的设置按钮用：窗开着又在同一页就关，其余同 openSettings。 */
  toggleSettings: (target?: string) => void
  /** 设置窗现在看哪一页；关着是 null。 */
  settingsWindow: { target: string } | null
  /** 本类面板的模板库与模板管理窗。 */
  templates: TemplateBook
  openTemplates: () => void
  openDialog: (dialog: ShellDialog) => void
  /** 打开面板自己声明的对话框（spec.dialogs）；params 原样交给那个对话框的 params 属性（例：仓位簿的平仓确认框要平哪几条）。 */
  openPanelDialog: (name: string, params?: unknown) => void
  /** 复制这个面板（跟窗口菜单的「克隆」一样，照 ATAS 的 Clone Window）；格子满了是 null。 */
  clone: (() => void) | null
}

/** 「连接」窗的三块。 */
export type ConnectionsPage = 'connections' | 'agent'

/** 面板向外壳请求的对话框：连接、品种、未实装功能说明、建告警。 */
export type ShellDialog =
  /** page：打开时先显示「连接」窗的哪一块（行情数据源 / 交易账户 / Agent），不给是行情数据源；connection：落在连接列表里这个连接的设置上（#1651）；
   *  add：打开就进「添加」表单，provider 是预选的提供方（不给是第一个，品种搜索，#1652）。 */
  | { type: 'connections'; page?: ConnectionsPage; connection?: string; add?: { provider?: string } }
  /** 设置窗口（左栏分页 + 搜索）；page 是落在哪一页的 id（页表在 shell/settings-pages.ts），不给就是第一页；entry 是翻译页选中的文案 id（检查模式右键「编辑翻译…」）。 */
  | { type: 'settings'; page?: string; entry?: string }
  /** 关于窗口：标识、版本、版权、源码地址。 */
  | { type: 'about' }
  /** mode：switch 换品种（默认）、compare 叠加、watchlist 往自选列表 list 里加（可以连着加几个，再点一下去掉）。 */
  | {
      type: 'instruments'
      widgetId?: string
      symbol?: string | null
      query?: string
      mode?: 'switch' | 'compare' | 'watchlist'
      list?: string
    }
  | { type: 'unbuilt'; name: string; reference: string }
  /** 建价格告警（symbol、price、condition 是预填的，不给 price 用现价）；给了 id 是改那一条。 */
  | { type: 'alert'; symbol?: string; price?: number; condition?: AlertCondition; id?: string }

/** 面板对话框拿到的属性：params 是 ctx.openPanelDialog(name, params) 传的，每个对话框自己认它要的形状。 */
export type PanelDialogProps = { ctx: PanelContext; open: boolean; onClose: () => void; params?: unknown }

export type PanelStatus = 'unbuilt' | 'no-symbol' | 'disconnected' | 'empty' | 'loading' | 'ready'

/**
 * 行右边的收藏星（照 TradingView 图型下拉的星）：点星只改收藏，不选这一行、不关菜单。
 * 星的 aria-label 是「收藏：<行名>」/「取消收藏：<行名>」。
 */
export type MenuFavorite = { on: boolean; onToggle: () => void }

export type MenuEntry =
  | {
      type: 'item'
      label: string
      /** 行首的小图标（照 TradingView 图型下拉的图标列）。 */
      icon?: ReactNode
      onSelect: () => void
      disabled?: boolean
      checked?: boolean
      /** 勾选项点了不关菜单（自选右键的「加到自选」里一个个勾列表）。 */
      keepOpen?: boolean
      /** 勾选项的样子：开关（自选设置的 Table view）。默认是勾选框。 */
      switch?: boolean
      hint?: string
      keys?: string
      favorite?: MenuFavorite
    }
  | {
      type: 'submenu'
      label: string
      icon?: ReactNode
      entries: MenuEntry[]
      /** 点这一行本身（不是里面的子项）做的事；子菜单照样打开。 */
      onSelect?: () => void
      checked?: boolean
      keys?: string
      favorite?: MenuFavorite
    }
  | {
      /** 一行色点，点一个就选（照 TradingView 自选右键菜单最上面的 Flag/Unflag：标题一行，下面一排七个色点）。 */
      type: 'swatches'
      label: string
      keys?: string
      options: readonly { label: string; className: string; checked: boolean; onSelect: () => void }[]
    }
  | { type: 'separator' }
  /** 一组的小标题（照 TradingView 自选设置菜单的 GROUP BY、CUSTOMIZE COLUMNS）：不能点。 */
  | { type: 'heading'; label: string }
  /** 单选一组（带小标题的 Menu.RadioGroup）：点一项就选它，菜单不关。 */
  | {
      type: 'radios'
      label: string
      options: readonly { label: string; value: string }[]
      value: string
      onSelect: (value: string) => void
    }

export type ToolSpec = {
  id: string
  label: Text
  side: 'left' | 'right'
  /** 不可隐藏（品种、联动组这类定位元素）。 */
  keep?: boolean
  /**
   * 用途分组（#352）：相邻两个工具都写了分组、而且不一样，中间画一道分隔线。没写分组的面板工具条不画线。
   * 分组跟 side 无关，但分隔线只画在同一侧的相邻工具之间。
   */
  cluster?: string
  /**
   * 放不下时先收谁：数大的先收进 ⋮，同档的靠后的先收，缺省 5；keep 的不收。
   * 这是按常用程度排的（没有使用统计，凭 TradingView 顶栏的常用顺序定，有统计后再调），不是按位置排的。
   */
  fold?: number
  /** 这个工具现在要不要出现（例：Footprint 设置只在图型是 Footprint 时）；false 时工具条与 ⋮ 里都没有它。缺省总是出现。 */
  available?: (ctx: PanelContext) => boolean
  /** 工具条上的样子；返回 null（例：还没有数据的行情块）时这一项不占位，连它前面的分隔线也不画。 */
  render: (ctx: PanelContext) => ReactNode
  /** 放不下时进 ⋮ 菜单的样子。只读的信息块（价格、统计）不给：放不下就隐藏，⋮ 里放的是能点的东西。 */
  menu?: (ctx: PanelContext) => MenuEntry
}

export type PanelSpec = {
  kind: PanelKind
  /**
   * 新面板默认从工具条上收起的工具（id）：功能不删，⋮ 菜单里照旧能用，用户也能放回工具条（showAllTools / 隐藏工具）。
   * 没动过工具条的面板都按它收起（config.ts toolbarOf）；动过以后照存着的。
   */
  defaultHiddenTools?: readonly string[]
  /** 设置窗左边的分类（照 TradingView 设置窗：竖排、全部可见，一次看一页）。字段的 tab 不在这里的，不出现在设置里（工具条等别处已能改）。 */
  tabs: readonly (readonly [string, Text])[]
  fields: readonly FieldSpec[]
  /** 分类分段（图表：图表 / 订单流 / 绘图）：每段一个小标题，段里列分类 id；没列进任何一段的分类排在最后、不带标题。省略就是不分段。 */
  tabSegments?: readonly (readonly [Text, readonly string[]])[]
  /** 没有字段也要列出来的分类（还没做的功能页，如图表的「事件」）：页里写「未实装」。 */
  placeholderTabs?: readonly string[]
  /** 不列在左边分类里、只能用 openSettings(id) 打开的分类（图表的「工具条」：定制入口在工具条自己的菜单里，不算设置内容）。 */
  unlistedTabs?: readonly string[]
  /** 面板本体在设置窗左边「图上的指标」之前的名字（图表叫「主图」）。 */
  settingsTitle?: Text
  /** 设置窗标题里的窗名（图表写「品种 · 周期」）；省略时写面板本体的名字。 */
  settingsHeading?: (ctx: PanelContext) => string
  /** 页内按字段 group 分小节的页签（如成交量轨迹的「显示 / 失衡」）；别的页签整页是一节。 */
  objectTabs?: readonly string[]
  /** 一组的标题随设置变（图表的线类图样式项，组名就是当前图表类型名）：group 是字段 group 的源文，返回 undefined 用字段自己的 group 名。 */
  groupTitle?: (group: string, settings: Readonly<Record<string, SettingValue>>) => string | undefined
  /** 图层（如图上的指标）在设置窗「图上的指标」列表里的名字。 */
  layerName?: (layer: Layer) => string
  /** 图层在设置窗「图上的指标」列表里的色点（图表取指标第一条线的颜色，比较品种取它的线色）；返回 undefined 就不画点。 */
  layerColor?: (layer: Layer) => string | undefined
  /** 图层页上两处说法：显示开关、移除按钮（省略时是图表的「在图上显示」「从图上移除」；磁带的提醒叫「启用」「删掉」）。 */
  layerCopy?: { show: string; remove: string }
  /** 这个图层是不是指标：是的加的时候记进跨工作区的「最近使用的指标」（只有图表有指标）。 */
  indicatorLayers?: (ref: string) => boolean
  /** 这类面板认得的绘图工具 id（面板动作 drawingTool 用它校验）；省略是没有绘图工具。 */
  drawingTools?: (id: string) => boolean
  /**
   * 设置项现在改了也不生效时的原因（例：图表的柱从逐笔建时「复权」没用，#460）：设置页把这一项灰掉，名称下面写原因；能改是 null。
   * 现在只有下拉（enum）会灰，别的类型用到再接。
   */
  fieldBlocked?: (key: string, ctx: PanelContext) => string | null
  /** 图层的参数表；返回字符串表示这个图层没有可调参数的原因。 */
  layerInputs?: (layer: Layer) => readonly LayerInput[] | string
  /**
   * 品种搜索里选了「图表对比」的一项（相同百分比坐标轴 / 新价格坐标轴）后怎么加到这个面板上，返回要执行的动作。
   * 没有的面板不能对比，品种搜索里不出那一栏。
   */
  compare?: (symbol: string, scale: 'percent' | 'scale' | 'pane', config: PanelConfig) => PanelAction[]
  columns?: readonly ColumnSpec[]
  tools?: readonly ToolSpec[]
  Body: ComponentType<{ ctx: PanelContext }>
  /** 面板自己的对话框（如图表的指标库、对象树）；工具条和主体都能用 ctx.openPanelDialog 打开。 */
  dialogs?: Record<string, ComponentType<PanelDialogProps>>
  /** 当前状态（给 Agent 的 describe 用）；省略时视为未连接。 */
  status?: (instance: PanelInstance) => PanelStatus
}
