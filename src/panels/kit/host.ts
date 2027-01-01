// SPDX-License-Identifier: AGPL-3.0-only
import type { createTicketPriceInbox, TicketPrice } from './order/ticket-price'
import type { Readable } from '@tanstack/react-store'
import type { AgentPermissions } from '../../connections/agent/agent-permissions'
import type { Connection } from '../../connections/connect/connection'
import type { ConnectionAction } from '../../connections/connect/connection-actions'
import type { AgentPref } from '../../connections/agent/agents'
import type { ReplaySave, ReplayTemplate } from '../../connections/sources/replay'
import type { LaunchBacktest, ReportRef } from '@katanaview/market/wire/engine-launch'
import type { RiskActionInput } from '@katanaview/market/wire/trading'
import type { ExecutionClient, RiskResult } from '../../execution/client'
import type { LedgerAction, Ledger } from '@katanaview/ledger'
import type { HotkeyBindings } from '../../hotkeys/bindings'
import type { DisplayZone } from '../../time/zone'
import { createContext, useContext } from 'react'
import type { AgentReplyLanguage } from '../../i18n/agent-language'
import type { TranslateFlags } from '../../i18n/message-class'
import type { AutoName } from './workspace-auto-name'
import type { Language } from '../../i18n/locale'
import type { TranslationOverrides } from '../../i18n/overrides'
import type { Appearance } from '../../styles/appearance'
import type { VoicePrefs } from './alerts/voice-prefs'
import type { AlertPrefs } from './alerts/alert-prefs'
import type { SoundSettings } from './alerts/alert-sound'
import type { SoundEventPrefs } from './alerts/sound-events'
import type { SymbolNotes } from './symbol/symbol-notes'
import type { IndicatorTemplate } from './settings/indicator-templates'
import type { DrawingToolAction, DrawingToolPrefs } from './drawing/drawing-tools'
import type { AlertAction } from '@katanaview/alerts'
import type { LinkBus } from './link-bus'
import type { StockPreview } from './symbol/stock-preview'
import type { ActionResult, DrawingSync, PanelAction, PanelInstance, Settings } from './types'
import type { TargetAction, TargetPortfolio } from './order/targets'
import type { Watchlist, WatchlistAction } from './symbol/watchlists'
import type { Screen, ScreenAction } from './screens'
import type { RemovedScript, SavedScript, ScriptLibraryAction } from '../../analysis/script/library'
import type { MyTool, MyToolAction } from '../../analysis/tools'
import type { UserPage, UserPageAction, UserPageResult } from '../../analysis/user-page'
import type { LedgerOutcome } from '../../ledger/outcome'
import type { BriefBook } from '../../analysis/brief/book'

// 面板向宿主（工作区）要的东西只有这些：读跨工作区的个人偏好、切换指标收藏、改自选列表与告警；告警面板还要看见并开关
// 各磁带面板的提醒；同组的图之间同步十字线与可见时间范围走 link 这条短暂通道。面板实例本身的修改仍只走 ctx.dispatch，
// 改别的面板走 panelAction（跟 ctx.dispatch、Agent 的 exec 同一个入口）。
// 面板只依赖这个接口，不依赖工作区的实现；工作区的控制器满足它，在路由里挂上。

/** 个人偏好里最多存多少个自定义的周期。 */
export const MAX_CUSTOM_INTERVALS = 60
/** 命令搜索的「最近」最多记几项（照 TradingView Quick Search 的 Recent search）。 */
export const MAX_QUICK_SEARCH_RECENTS = 8

/**
 * 跨工作区、跟账户走的个人数据：指标收藏与最近使用、品种收藏、图表周期面板里折叠的节与自定义的周期、开着的数据源连接、Agent 连接、自选列表、
 * 价格告警、目标组合（#337）、提示音的总音量与静音、确认门槛、显示时区、界面语言。工作区负责存取，面板只读。
 */
export type Prefs = {
  indicatorFavorites: string[]
  /** 收藏的资产（品种搜索里加星的，资产代码如 BTC）。 */
  symbolFavorites: string[]
  indicatorRecents: string[]
  /** 最近选过的品种（品种代码，最新的在前，最多 MAX_RECENT_SYMBOLS 个）：品种块的搜索里顶上列出来。 */
  recentSymbols: string[]
  /** 命令搜索里最近选过的几项（条目 id，最新的在前，最多 MAX_QUICK_SEARCH_RECENTS 个；#697）。 */
  quickSearchRecents: string[]
  /** 周期面板里折叠着的节（节的 id）。 */
  timeframeFolds: string[]
  /** 用户自定义的非时间柱周期（周期的存法，见 chart/timeframes.ts）。 */
  customIntervals: string[]
  /** 连接列表（connections/connection.ts）；哪些数据源开着用 openSourceIds 取。 */
  connections: Connection[]
  /** 每个数据集选定的来源（#450）：数据集 id → 数据源 id；没有的数据集是「自动」。连接窗「数据集来源」里改。 */
  datasetSources: Record<string, string>
  agent: AgentPref
  /** 各个 Agent 的权限（决策记录 0018）：只有界面能改。 */
  agentPermissions: AgentPermissions
  watchlists: Watchlist[]
  /** 告警线的颜色、只画生效的、弹出提示与系统通知（设置 › 告警）。 */
  alertPrefs: AlertPrefs
  /** 目标组合（Plans 层，决策记录 0022）：再平衡台读写，Cockpit 以后也读。 */
  targets: TargetPortfolio[]
  sound: SoundSettings
  /** 逐事件的提示音（#744，设置 › 声音）：每个事件开不开、响哪个音；总开关与音量在 sound 里，压过这里。 */
  soundEvents: SoundEventPrefs
  /** 语音播报（#3048，设置 › 声音 › 语音播报）：开关、语音、语速、音量、念哪几档；顶栏静音压过它。 */
  voice: VoicePrefs
  /** 主题与减少透明度（#370）：画在画布上的面板读 CSS 变量，主题变了要重读（styles/appearance.ts 的 useThemeRevision）。 */
  appearance: Appearance
  /**
   * 关闭改过的面板前确认（#750，设置 › 通用）：null 是每次都问；'forever' 是选了「不再询问」；'YYYY-MM-DD'（本机日期）是那天选了「今天不再问」。
   * 怎么判在 workspace/close-confirm.ts。
   */
  closeMute: string | null
  /** 工作区教程看过了（#2290）：「跳过」「完成」或 Esc 关掉以后是 true，首次进工作区不再自动弹；菜单 › 帮助 › 工作区教程照样能再看。 */
  workspaceTourSeen: boolean
  /** 各工作区偏离默认交易栏的选项。与面板分格、联动组和交易权限分开保存。 */
  tradeBars?: Record<string, readonly string[]>
  /** 「超过这个名义价值要确认」（kit/confirm-rule.ts）：空串是不确认（默认），填了超过它的单先弹确认框。全应用共用这一项。 */
  confirmAbove: string
  /** 「原生随单止盈止损」（默认开）：交易所能随单挂、挂单没成交时，给它加止盈止损就撤了带随单止盈止损重挂，不由网关代管。 */
  nativeBracketAttach: boolean
  /** 当前交易账户（账户号；空串是没选过）：下单面板与盘口共用这一个选择，改一处另一处跟着变（#1702）。不在能下单的账户里（断了、归档了）就退回第一个。 */
  tradeAccount: string
  /** 各工作区账户面板共同查看的账户。与下单账户分开，未选时不自动查看实盘。 */
  viewAccount?: string
  /** 显示时区（用户 2026-10-17 定的，默认本地）：所有面板、图表的时间都按它写；图表可以单独改（设置 › 时间轴 › 时区）。见 0023。 */
  displayZone: DisplayZone
  /** 用户改过的快捷键（#239，设置 › 快捷键）：只记改过的动作，没改过的用快捷键表里的默认键。见 0015。 */
  hotkeys: HotkeyBindings
  /** 界面语言（#382，决策记录 0034）：跟随系统（默认）或固定一种；实际用哪种由 i18n/locale.ts 的 resolveLocale 定。 */
  language: Language
  /** 用户改过的译文（#1461，规格 #1460）：语言 → 改过的条目，只记改过的几条，其余照内置译文。分层与回退见 i18n/layers.ts。 */
  translations: TranslationOverrides
  /** 三个翻译开关（#1506，设置 › 外观）：界面、提示、新建数据的名字；关掉的那一类显示源文，默认全开。分类见 i18n/message-class.ts。 */
  translate: TranslateFlags
  /** Agent 回复语言（#1506）：跟随界面（默认）/ 中文 / English；交给 Agent 的上下文，window.katana 的 replyLanguage 读得到。 */
  agentReplyLanguage: AgentReplyLanguage
  /** 检查模式（#1469，设置 › 外观）：开着时语言清单里有伪语言「文案 id」（i18n/inspect.ts），每条文案显示成它的 id。默认关。 */
  inspect: boolean
  /** 回放模板（#163）：存下的回放设置，从回放控制条的「模板」里从头再开。 */
  replayTemplates: ReplayTemplate[]
  /** 我的脚本（#182）：存下的指标脚本，从指标库的「我的脚本」里加到图上。 */
  scripts: SavedScript[]
  /** 我的工具（#445）：从内置分析工具复制出来、改了参数的那些；分析组件的工具条上选。 */
  myTools: MyTool[]
  /** 自建分析页（#2783）：在设置 › 自建页面里拼的页，启用的进「+ 新面板」目录与分析组件的工具菜单。 */
  userPages: UserPage[]
  /** 品种的私人笔记（#703）：品种 id（代码.场所）→ 纯文本；改动走 setSymbolNote。 */
  symbolNotes: SymbolNotes
  /** 指标模板（#699）：存下的一组指标与参数，图表顶栏「指标模板」里套用到别的图；改动走 panelAction 的 indicatorTemplate。 */
  indicatorTemplates: IndicatorTemplate[]
  /** 画图工具的个人设置（#1039）：颜色面板里加的自定义颜色。 */
  drawingTools: DrawingToolPrefs
  /** 筛选方案（#705）：筛选器的「方案」菜单里存的条件、列与排序。 */
  screens: Screen[]
  /** 我的模板（#2279）：工作区标签右键「存为模板…」存下的工作区，「从模板新建」的「我的模板」里再建。旧的偏好里没有这一项。 */
  workspaceTemplates?: MyWorkspaceTemplate[]
  /** 模板库里收藏的模板（#2723）：模板 id，新收藏的在前。旧的偏好里没有这一项。 */
  templateFavorites?: string[]
  /** 模板库的「最近用过」（#2723）：模板 id → 最近一次用它建工作区的时间（毫秒）。旧的偏好里没有这一项。 */
  templateRecents?: Record<string, number>
}

/**
 * 一份「我的模板」。workspace 是一份工作区导出文件的内容（workspace/model.ts 的 serializeWorkspaceState，只有这一个工作区），
 * 由工作区那一层存、解码和搭建（workspace/templates.ts）；面板不读它。
 */
export type MyWorkspaceTemplate = { id: string; name: string; workspace: string }

/** 面板看得到的工作区：每个工作区里有哪些面板、存着的回放会话（只读；会话的修改走 panelAction 的 replaySession）。 */
export type HostWorkspaces = {
  workspaces: readonly {
    id: string
    name: string
    /** 自动起的名字的标记（kit/workspace-auto-name.ts）：有就按当前语言翻。 */
    autoName?: AutoName
    drawingSync?: Exclude<DrawingSync, 'off'>
    layout: { panes: readonly { widgets: readonly PanelInstance[]; activeWidgetIndex?: number }[] }
    replay?: ReplaySave | null
  }[]
}

export type StrategyRunDraft = {
  strategyId: string
  instrumentId: string
  symbol: string
  /**
   * 回测规则上次跟引擎哪一版核对过，那一版的策略说明和每个参数的 [标题, 单位, 说明]。
   * 引擎现在的说明跟它不一样，启动前列出来等人确认。启动的版本以引擎的清单为准。
   * versions：核对过的引擎版本，规则跟回测一样的和不一样的；change：不一样在哪，写给人看。
   */
  checked: {
    version: string
    declared: { summary: string; params: Record<string, readonly string[]> }
    versions: { same: readonly string[]; different: readonly string[] }
    change: string
  }
  params: Record<string, string | number | boolean>
  /** 从哪份回测来的：填启动窗口时给人参考，启动后跟着实例走。 */
  backtest: LaunchBacktest
}

export type OpeningSymbols = ReadonlyMap<string, 'pending' | { error: string }>

export type PanelHost = {
  store: Readable<{ prefs: Prefs; workspace: HostWorkspaces; openingSymbols?: OpeningSymbols }>
  toggleIndicatorFavorite: (ref: string) => void
  /** 存一个回放模板（同名替换）；满了回失败。删按名字。 */
  saveReplayTemplate: (template: ReplayTemplate) => ActionResult
  removeReplayTemplate: (name: string) => void
  /** 我的脚本的唯一修改入口：存（同一份脚本不重复存）、改名、删；存的结果 id 是那份脚本。 */
  scriptLibraryAction: (action: ScriptLibraryAction) => Promise<ActionResult & { removed?: RemovedScript }>
  saveStrategyLayer: (
    chart: PanelInstance,
    id: string,
    script: string,
    isCurrent: () => boolean,
  ) => Promise<ActionResult>
  /** 我的工具的唯一修改入口：复制、改名、改参数、删；复制的结果 id 是新工具。 */
  myToolAction: (action: MyToolAction) => ActionResult
  /** 自建分析页的唯一修改入口：建、改、删、启停、装载失败自动停用、导入；失败的结果逐项指到定义里的字段。 */
  userPageAction: (action: UserPageAction) => UserPageResult
  /** 筛选方案的唯一修改入口：另存为、保存、改名、复制、删；另存为与复制的结果 id 是新的那份。 */
  screenAction: (action: ScreenAction) => ActionResult
  /** 改确认门槛（全局唯一，只有界面能改，Agent 改不了）。 */
  setConfirmAbove: (value: string) => void
  /** 改「原生随单止盈止损」（全局唯一）。 */
  setNativeBracketAttach: (on: boolean) => void
  /** 选当前交易账户（下单面板、盘口共用，存在个人偏好里）。 */
  setTradeAccount: (id: string) => void
  /** 连上 / 断开一个数据源（连接窗的开关，也是图表空态「一键连接」的入口）。 */
  setConnection: (id: string, on: boolean) => void
  /** 连接列表的唯一修改入口（添加、设置、连接 / 断开、删除）；密钥不经这里，只经本机服务的保险箱接口。 */
  connectionAction: (action: ConnectionAction) => ActionResult
  /** 改显示时区（全局唯一，只有界面能改，Agent 改不了）。 */
  setDisplayZone: (zone: DisplayZone) => void
  /** 折叠 / 展开周期面板的一节（记在个人偏好里）。 */
  toggleTimeframeFold: (section: string) => void
  /** 加 / 删一个自定义的非时间柱周期（周期的存法）；已有的不重复加。 */
  addCustomInterval: (key: string) => void
  removeCustomInterval: (key: string) => void
  /** 自选列表的唯一修改入口，Agent 的 window.katana.watchlist 也走它。 */
  watchlistAction: (action: WatchlistAction) => ActionResult
  /** 画图工具个人设置的唯一修改入口（自定义颜色）。 */
  drawingToolsAction: (action: DrawingToolAction) => void
  /** 品种笔记的唯一修改入口：写空白等于删掉。 */
  setSymbolNote: (symbol: string, text: string) => ActionResult
  /** 目标组合的唯一修改入口（决策记录 0022）。 */
  targetAction: (action: TargetAction) => ActionResult
  /** 价格告警的唯一修改入口（建、改、停、恢复、删），Agent 的 window.katana.alert 也走它；告警在本机服务里，所以是异步的，连不上回失败。 */
  alertAction: (action: AlertAction) => Promise<ActionResult>
  /** 打开或聚焦某种面板（kind 是面板种类）：已有的切过去，没有就加到当前窗格；结果的 id 是那个面板。面板里「去某某面板」的链接用。 */
  showPanel: (kind: string) => ActionResult
  revealWidget: (workspaceId: string, widgetId: string, kind: string) => Promise<ActionResult>
  showScriptPanel: (chartId: string, kind: 'editor' | 'backtest', fileOrLayerId?: string) => ActionResult
  /** 提醒响了点「看图」、提醒面板点一行：让一张图看着这个品种并停在 at 那一刻（没有图就开一张）；结果的 id 是那张图。 */
  showAlertOnChart: (symbol: string, at: number, panel?: string) => ActionResult
  openStrategyRun?: (draft: StrategyRunDraft) => ActionResult
  /** 回到启动时记下的那份回测报告；图上已经不是那份了回失败，什么都不动。 */
  openReport?: (report: ReportRef) => ActionResult
  openOrderTicket: (chartId: string, quote: TicketPrice) => ActionResult
  ticketPrices: Pick<ReturnType<typeof createTicketPriceInbox>, 'subscribe'>
  /**
   * 问 Agent（#786）：打开会话浮窗；text 不是 null 时插入当前会话的输入框（不发送）。
   * 没连 Agent 的情形由调用方（kit/ask-agent.ts 的 askAgent）先处理，到这里一定连着。
   */
  askAgent: (text: string | null, source?: string) => ActionResult
  /**
   * 多股对比（复盘吧 Z97，#3005）：新开一个工作区，每只一对日 K + 分时，跨品种同步十字线、时间范围与交易日，并切过去。
   * 自选的多选与分组、选股表的多选、命令搜索用；最多 10 只（多的不放，结果的 message 里说）。结果的 id 是新工作区。
   */
  openCompare: (symbols: readonly string[]) => ActionResult
  /** 在 besideId 那个面板右边开一个新面板、带上设置（对话里「放到工作区」用）；结果的 id 是新面板。 */
  placePanel: (besideId: string, kind: string, settings?: Settings) => ActionResult
  /** 交易台账（只读：订阅 ledger.store 的 version，再 ledger.query / ledger.derive() 读）。 */
  ledger: Ledger
  /** A 股看板的稿件（#1802）：读订阅 briefs.store；收稿、接受、改、退回、判定只经它（briefs.receive / act / judge）。 */
  briefs: BriefBook
  /** 交易台账的唯一修改入口，Agent 的 window.katana.ledger 也走它（决策记录 0014）。导入器传 origin: 'import'。 */
  ledgerAction: (action: LedgerAction, origin?: 'ui' | 'import') => LedgerOutcome
  /**
   * 执行客户端（决策记录 0006、0029）：面板下单、改单、撤单、平仓只经它把「意图」发给本机服务里的网关，命令都返回 Promise（等结果期间按钮要置灰）；
   * 不直连场所、不写台账的订单与成交。读（持仓、委托、成交）走 ledger（本机记录与服务拥有的镜像一起），状态（交易锁、待确认、结束弹窗、风控读数）订阅 execution.store。
   */
  execution: ExecutionClient
  /** 风险限额的唯一修改入口（决策记录 0021）：设、删限额，确认或取消待生效的放宽，发给服务里的风控；Agent 不能走它，只能读 risk.status。 */
  riskAction: (action: RiskActionInput) => Promise<RiskResult>
  /** 改另一个面板（告警面板开关磁带提醒用）：跟 ctx.dispatch、Agent 的 exec 是同一个入口。 */
  panelAction: (widgetId: string, action: PanelAction) => ActionResult
  /** 人点「标为已核对」（#712）：Agent 做的面板，或它的一个图层（给 layerId）。只给界面，Agent 的接口里没有这个动作。 */
  verifyAgentWork: (widgetId: string, layerId?: string) => ActionResult
  /** 联动组内的短暂通道：同步十字线与可见时间范围（视图状态，不入存档，不走 panelAction；见 link-bus.ts）。 */
  link: LinkBus
  /**
   * 个股预览（#2985）：宿主挂的单例浮层。列表经 open 请求打开（带来源列表的有序代码与名字），后台刷新经 update 跟上；
   * 浮层的状态也在它上面（kit/symbol/stock-preview.ts）。界面状态，不进存档、不走 panelAction。
   */
  stockPreview: StockPreview
}

export const PanelHostContext = createContext<PanelHost | null>(null)

export function usePanelHost(): PanelHost {
  const host = useContext(PanelHostContext)
  if (!host) throw new Error('PanelHostContext missing')
  return host
}
