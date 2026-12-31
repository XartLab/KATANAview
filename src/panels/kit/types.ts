// SPDX-License-Identifier: AGPL-3.0-only
import type { Drawing } from '@katanaview/chart'
import type { ComponentType, ReactNode } from 'react'
import type { ReplaySave } from '../../connections/sources/replay'
import type { LinkGroup } from '../../ui/Led'
import type { AlertCondition } from '@katanaview/alerts'
import type { WatchOffer } from './alerts/watch-offer'
import type { MarketScope, PanelKind } from '../catalog'
import type { AccountChoice } from './order/position-accounts'
import type { Text } from '../../i18n/text'
import type { Board, WhiteboardOp } from './whiteboard-model'

// 面板契约：每个面板只声明 schema（设置 / 列 / 工具条）和自己的主体；
// 设置栏、模板九动作、列与工具条定制、右键菜单、空态和 Agent 接口都由 kit 统一提供。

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
  /** 改变作用范围时，一并还原只对上个范围有效的选择，作为同一次面板操作。 */
  resetOnChange?: readonly string[]
  /** 被别的项的 `resetOnChange` 清掉时，填过的值换成它（撤销、模板、恢复默认带回来的旧值也算）；不给就删掉，回到默认。 */
  resetTo?: string
  /** 这一项的改动不进撤销历史，撤销别的设置时也留眼下的值（浏览位置这类视图状态：帮助面板的文档与章节）。带 sync 的本来就不进。 */
  noHistory?: true
  /** 只在面板品种的数据源声明了这项能力时出现（例：复权，#460）；没有就不在设置页里画它，存着的值也不生效（由面板自己按能力取）。 */
  needs?: 'adjust'
  /** 全局设置：值存在个人偏好里（所有面板共用一个），不存进这个面板的配置；Agent 改不了。设置页照常画它。 */
  pref?: 'confirmAbove' | 'nativeBracketAttach'
  /** 这一项的值是写的人自己写的一份定义（分析工具的定义）：Agent 写了它，面板就算 Agent 做的，带「Agent · 未核对」（#712）。 */
  authored?: true
  /** 这一项现在不起作用时返回 true：设置页把它灰掉（值保留，Agent 照样能改）。例：磁吸范围只在磁吸选「弱」时生效。数字、开关、下拉认。 */
  disabledWhen?: (settings: Readonly<Record<string, SettingValue>>) => boolean
  /** 这一项只在当前品种满足条件时显示（设置里的值照样存、Agent 照样能改）：priceLimit 是品种的交易规则设了涨跌幅（A 股），加密货币等没有。 */
  requires?: 'priceLimit'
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
  | (FieldBase & { type: 'color'; default: string })

export type ColumnSpec = {
  id: string
  /** 列名：静态表里是消息描述符（msg），显示前用 textOf 翻；其余面板仍是中文字符串。 */
  label: Text
  width: number
  align?: 'left' | 'right'
  fixed?: boolean
  /** 值越小越优先，未标优先级的表仍按原布局滚动。 */
  priority?: number
  /** 窄格保留操作列，仍尊重用户手动隐藏。 */
  keepVisible?: boolean
  /** 末列随横向滚动贴右，给收列开关留位。 */
  stickyEnd?: boolean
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
  /** 我的脚本的文件身份。script 保留上次运行的快照。 */
  scriptId?: string
  before?: LayerVersion
} & AgentMark

/** 脚本图层改之前的样子：换脚本、改参数时留一份，回测面板拿它对照，也能切回去。 */
export type LayerVersion = Pick<Layer, 'script' | 'params'>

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
  /** 设置栏（停靠在面板右边）拖出来的宽度，像素；没拖过用默认（#352）。 */
  dockWidth?: number
  /** 放进这个工作区的先后（越大越晚），联动组没有图表时按它选主面板（#2357 决定 1）。成套建出来的与旧存档里的没有这一项。 */
  placed?: number
  /** 图上的绘图，按品种存（照 TradingView 布局里按品种存画图，#694）：换品种换成那个品种的，换回来还在。没画过没有这一项。 */
  drawings?: Record<string, readonly Drawing[]>
  /** 研究白板的场景：正式元素与待人接受的建议（kit/whiteboard-model.ts）。只有白板面板有。 */
  board?: Board
} & AgentMark

/** UI 与 Agent 共用的唯一修改通道。 */
export type PanelAction =
  | { type: 'set'; key: string; value: SettingValue }
  | { type: 'rename'; title: string }
  | { type: 'symbol'; symbol: string | null }
  | { type: 'group'; group: LinkGroup | null }
  /**
   * 把这个面板所在联动组里的图表摆到 symbol 的 [from, to] 这一段（毫秒，含头尾；照 TradingView 点交易列表的一笔，主图滚到那一笔）。
   * 图表本身调就是它自己和同组的图；别的面板（日志）调就是同组的图。先用 symbol 动作换品种，这个动作等图换好、数据到了再摆；
   * orderId 是本次定位的台账委托号，只在点击包含这张单的合并成交标记时优先选中。
   * 没进联动组的非图表面板没有对象，会失败。可见范围是视图状态，不存档。
   */
  | { type: 'showRange'; symbol: string; from: number; to: number; trip?: string; orderId?: string }
  /**
   * 拿起一个绘图工具（tool 是绘图工具的 id，null 是放下），跟点绘图栏、按绘图快捷键一样（命令搜索 #697、window.katana 用）。
   * 拿着的工具是视图状态，不存档：宿主经联动通道（link-bus 的 drawingTool）只递给这一个面板。面板认不认得这个工具由 spec.drawingTools 说。
   */
  | { type: 'drawingTool'; tool: string | null }
  /**
   * 图左上角的快捷市价买 / 卖（Shift+B / Shift+S，照 TradingView 新版的 Buy Market / Sell Market）：宿主只递给这一个图表面板，
   * 面板按「超过这个名义价值要确认」那一条规则下单或先弹确认框。是一次交易，不存档、不进撤销；Agent 不能发（只能给建议）。
   */
  | { type: 'quickTrade'; side: 'buy' | 'sell' }
  /**
   * 看不见的页签上有事（#2291，KatanaUI#107「注意力」）：on 为 true 给这个面板记一笔 topic 那类事，false 撤掉这一类（断线恢复了）。
   * 只给工作台自己的事件源发（workspace/follow-tab-attention.ts）；面板正在前面时不记，成了格子里的当前页就清掉。不存档、不进撤销，Agent 不能发。
   */
  | { type: 'attention'; topic: AttentionTopic; on: boolean }
  | { type: 'column'; id: string; visible?: boolean; width?: number }
  | { type: 'moveColumn'; id: string; to: number }
  | { type: 'tool'; id: string; hidden: boolean }
  | { type: 'moveTool'; id: string; to: number }
  | { type: 'showAllTools' }
  | { type: 'resetTab'; tab: string }
  /** params：只存与默认值不同的项（例：比较图层的品种）。 */
  | { type: 'addLayer'; ref: string; params?: LayerParams; script?: string; scriptId?: string }
  /** script：换掉脚本，图层还是那一层；before: null 是不再留着改之前的那份。 */
  | {
      type: 'layer'
      id: string
      hidden?: boolean
      collapsed?: boolean
      remove?: boolean
      params?: LayerParams
      script?: string
      before?: null
    }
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
   * 设置栏（#352）：target 是要看的一页（页签 id、图层 id，空串是第一页）；null 是关。toggle：栏正开着、又落在同一页时关掉（点入口按钮第二次是关闭）。
   * 一次只开一个面板的设置栏：开这个就关掉别的。开关状态不存档（重新打开应用不会自己弹出来）。
   */
  | { type: 'settings'; target: string | null; toggle?: boolean }
  /** 撤销本次修改（#1832）：把这个面板的设置整份换回设置栏打开那一刻的样子（设置栏关着时失败）。栏保持开着。 */
  | { type: 'settingsRevert' }
  /** 设置栏的宽度（像素，夹进 DOCK_WIDTH_MIN..MAX），跟着面板存。 */
  | { type: 'settingsWidth'; width: number }
  /** 存下一个品种的全部绘图（图上画了、改了、删了时由图表发；空数组是清掉这个品种的）。 */
  | { type: 'drawings'; symbol: string; drawings: readonly Drawing[] }
  /** 研究白板（kit/whiteboard-model.ts）：Agent 只能 propose；set、accept、reject 只给人，store 在入口拦。 */
  | ({ type: 'whiteboard' } & WhiteboardOp)
  | {
      type: 'template'
      /** link：只把这个面板记成在用 name（不改设置）；撤销删除模板时把原来引用它的面板接回去（#724）。 */
      op: 'load' | 'save' | 'add' | 'delete' | 'rename' | 'default' | 'reset' | 'import' | 'link' | 'preset'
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
  /** 打开设置栏（已经开着就切到那一页，不会关）：可指定一页（页签 id / 图层 id）。右键菜单、图例的双击这类「去改某一项」用它。 */
  openSettings: (target?: string) => void
  /** 工具条上的设置按钮用：栏开着又在同一页就关，其余同 openSettings。 */
  toggleSettings: (target?: string) => void
  /** 设置栏现在看哪一页；关着是 null。changed：打开设置栏以来这个面板的设置改过（「撤销本次修改」可点）。 */
  settingsDock: { target: string; changed: boolean } | null
  /** 本类面板的模板库与模板管理窗。 */
  templates: TemplateBook
  openTemplates: () => void
  openDialog: (dialog: ShellDialog) => void
  /** 打开面板自己声明的对话框（spec.dialogs）；params 原样交给那个对话框的 params 属性（例：仓位簿的平仓确认框要平哪几条）。 */
  openPanelDialog: (name: string, params?: unknown) => void
  /** 这个面板所在的格子：现在是不是全屏着，以及切换全屏（这一格占满整个屏幕；workspace/pane-fullscreen.ts）。 */
  pane: { fullscreen: boolean; toggleFullscreen: () => void }
}

/** 「连接」窗的两页。 */
export type ConnectionsPage = 'connections' | 'agent'

/** 面板向外壳请求的对话框：连接、品种、未实装功能说明、建告警。 */
export type ShellDialog =
  /** page：打开时先显示「连接」窗的哪一块（连接 / Agent），不给是连接；connection：落在连接列表里这个连接的设置上（顶栏状态药丸，#1651）；
   *  add：打开就进「添加」表单，provider 是预选的提供方（不给是第一个，品种搜索，#1652）。 */
  | {
      type: 'connections'
      page?: ConnectionsPage
      connection?: string
      /** market：要的是行情数据（品种搜索、指标来的），不是交易账户。 */
      add?: { provider?: string; paperMarket?: 'ashare' | 'crypto'; matching?: 'sandbox'; market?: true }
    }
  /** 设置窗口（左栏分页 + 搜索）；page 是落在哪一页的 id（页表在 shell/settings-pages.ts），不给就是第一页；entry 是翻译页选中的文案 id（检查模式右键「编辑翻译…」）。 */
  | { type: 'settings'; page?: string; entry?: string }
  /** mode：switch 换品种（默认）、compare 叠加、watchlist 往自选列表 list 里加（可以连着加几个，再点一下去掉）。 */
  | {
      type: 'instruments'
      widgetId?: string
      symbol?: string | null
      query?: string
      /** 搜索词是在图上敲完又敲了回车交过来的：结果出来后第一行的代码正好等于搜索词（6 位精确命中）才选中，不然留着让用户自己挑。 */
      enter?: boolean
      mode?: 'switch' | 'compare' | 'watchlist'
      list?: string
      /** 键盘精灵（#2235）在没有任何能换品种的面板的工作区里开的：选中后开一张图表放这个品种。 */
      placeChart?: boolean
    }
  | { type: 'unbuilt'; name: string; reference: string }
  /** 应用内帮助：不是弹窗，工作区直接打开帮助面板（地址写法见 panels/help/help-address.ts）。 */
  | { type: 'help'; address: string }
  /** 建提醒（symbol、price、condition 是预填的，不给 price 用现价）；给了 id 是改那一条；watch 是图上的指标、画线、策略信号（#1991）。 */
  | { type: 'alert'; symbol?: string; price?: number; condition?: AlertCondition; id?: string; watch?: WatchOffer }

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
      /** 选了菜单不关（多选的勾选项：板块筛选、搜索窗里勾进几个列表）。 */
      keep?: boolean
      hint?: string
      keys?: string
      favorite?: MenuFavorite
    }
  | {
      type: 'submenu'
      label: string
      icon?: ReactNode
      entries: MenuEntry[]
      /** 弹层里画别的内容而不是 entries（替换面板的带搜索目录）：此时 entries 留空，弹层外包 Menu.FilterProvider。 */
      content?: ReactNode
      /** 点这一行本身（不是里面的子项）做的事；子菜单照样打开。 */
      onSelect?: () => void
      checked?: boolean
      keys?: string
      favorite?: MenuFavorite
    }
  | { type: 'separator' }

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
  /** 同 menu，但那几项平铺进 ⋮（#1832：1～2 项的二级菜单拆回上一级，如撤销 / 重做）；给了 menuItems 就不用 menu。 */
  menuItems?: (ctx: PanelContext) => MenuEntry[]
}

export type PanelSpec = {
  kind: PanelKind
  /** 设置栏的页签（照 OpenMarket 设置栏：一排页签，一次看一页）。字段的 tab 不在这里的，不出现在设置里（工具条等别处已能改）。 */
  tabs: readonly (readonly [string, Text])[]
  fields: readonly FieldSpec[]
  /** 面板本体在设置栏对象菜单里的名字（图表叫「主图」）。 */
  settingsTitle?: Text
  /** 设置栏顶上的标题（图表写「品种 · 周期」）；省略时写面板本体的名字。 */
  settingsHeading?: (ctx: PanelContext) => string
  /** 页内按字段 group 分小节的页签（如成交量轨迹的「显示 / 失衡」）；别的页签整页是一节。 */
  objectTabs?: readonly string[]
  /** 图层（如图上的指标）在设置栏对象菜单里的名字。 */
  layerName?: (layer: Layer) => string
  /** 图层在设置栏对象菜单里的色点（图表取指标第一条线的颜色，比较品种取它的线色）；返回 undefined 就不画点。 */
  layerColor?: (layer: Layer) => string | undefined
  /** 图层页上两处说法：显示开关、移除按钮（省略时是图表的「在图上显示」「从图上移除」；磁带的提醒叫「启用」「删掉」）。 */
  layerCopy?: { show: string; remove: string }
  /** 这个图层是不是指标：是的加的时候记进跨工作区的「最近使用的指标」（只有图表有指标）。 */
  indicatorLayers?: (ref: string) => boolean
  /** 新增图层时是否同时打开它的回测报告。 */
  strategyLayer?: (layer: Layer) => boolean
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
  /** 多视图共用配置时，仅展示当前视图可编辑的列，保留其余视图的宽度与顺序。 */
  columnInView?: (id: string, config: PanelConfig) => boolean
  /** 内置预设仅覆盖列出的字段，列省略时保留当前顺序和宽度。不写入用户的模板簿。 */
  presets?: readonly { name: string; settings: Settings; columns?: readonly string[] }[]
  tools?: readonly ToolSpec[]
  /**
   * 工具条上已经写着认得出这个面板的标题（图表的品种条、自选的「列表」、分析面板的工具或看板下拉）：单独成格时头部不再写一遍名字，只给读屏。
   * 缺省 false：单独成格时头部写面板名（#2281：订单、仓位这类表格工具条上认不出是谁）。
   */
  showsOwnTitle?: boolean
  Body: ComponentType<{ ctx: PanelContext }>
  /** 面板自己的对话框（如图表的指标库、对象树）；工具条和主体都能用 ctx.openPanelDialog 打开。 */
  dialogs?: Record<string, ComponentType<PanelDialogProps>>
  /** 当前状态（给 Agent 的 describe 用）；省略时视为未连接。 */
  status?: (instance: PanelInstance) => PanelStatus
  /**
   * 哪些事算这个面板的事（#2291）：页签没在前面时命中的事在页签上点灯，切过去清掉。省略是什么都不认。
   * 常用的两种写法在 kit/attention.ts（同品种的、某几类全认）。
   */
  attention?: (signal: AttentionSignal, instance: PanelInstance) => boolean
}

/**
 * 工作台里能让页签点灯的三类事（#2291）：feed 是面板品种的数据源断开（恢复了撤掉），alert 是价格告警触发，fill 是执行网关的新成交。
 * 同一个页签上有几类时，灯取最重的那一类（轻重见 kit/attention.ts 的 TOPIC_ORDER）。
 */
export type AttentionTopic = 'fill' | 'alert' | 'feed'
export type AttentionSignal =
  | { topic: 'feed'; symbol: string }
  | { topic: 'alert'; symbol: string }
  | { topic: 'fill'; account: string; instrument: string }
