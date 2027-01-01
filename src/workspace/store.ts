// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import { textOf } from '../i18n/text'
import { createStore } from '@tanstack/react-store'
import { isDataSourceId, unknownSymbol } from '../connections/sources/data-sources'
import {
  newPublicConnection,
  openSourceIds,
  publicConnectionOf,
  sourceIdOf,
  type Connection,
} from '../connections/connect/connection'
import { applyConnectionAction, type ConnectionAction } from '../connections/connect/connection-actions'
import { mainInstruments } from '../connections/sources/main-instruments'
import { sourceHealth } from '../connections/sources/source-health'
import {
  connectedSources,
  datasetProvider,
  decodeDatasetChoices,
  liveSourceFor,
  sourceById,
} from '../connections/sources/sources'
import type { DataSource } from '../connections/sources/source-types'
import { now as clockNow } from '../connections/clock'
import { createBriefBook, type BriefPort } from '../analysis/brief/book'
import { markTab, NO_TAB_MARKS, pruneMarks, type TabMarks } from './follow/tab-attention'
import { log } from '../logging/log'
import {
  agentKey,
  clampLevel,
  decodeAgentPermissions,
  EMPTY_PERMISSIONS,
  MAX_AGENTS,
  newGrant,
  normalizeLevels,
  normalizeScope,
  RESOURCES,
  type AgentGrant,
  type AgentIdentity,
  type Levels,
  type AgentScope,
  type Resource,
} from '../connections/agent/agent-permissions'
import { decodeAgentPref, DEFAULT_AGENT, type AgentPref } from '../connections/agent/agents'
import { normalizeAliceUrl } from '../connections/agent/alice'
import { applyWhiteboard } from '../panels/kit/whiteboard-model'
import { alertActionResult } from '../panels/kit/alerts/alert-result'
import { alertsOffline, runAlertAction } from '../connections/service/alerts-mirror'
import { decodeSymbolNotes, writeSymbolNote } from '../panels/kit/symbol/symbol-notes'
import { workspaceName as displayName } from '../panels/kit/workspace-name'
import {
  currentReplay,
  decodeReplayTemplates,
  replayFollows,
  upsertReplayTemplate,
  type ReplayTemplate,
} from '../connections/sources/replay'
import {
  applyIndicatorTemplate,
  decodeIndicatorTemplates,
  saveIndicatorTemplate,
  templateLayers,
} from '../panels/kit/settings/indicator-templates'
import { isPanelKind, type MarketScope, type PanelKind } from '../panels/catalog'
import {
  addLayer,
  moveColumn,
  moveLayer,
  moveTool,
  clearStale,
  resetTab,
  setSetting,
  setToolHidden,
  updateColumn,
  updateLayer,
} from '../panels/kit/config'
import { clampDockWidth, nextSettingsTarget, settingsObjects } from '../panels/kit/settings/settings-model'
import { applyTemplateAction, configForNewPanel, emptyBook } from '../panels/kit/settings/templates'
import { MAX_CUSTOM_INTERVALS, MAX_QUICK_SEARCH_RECENTS, type Prefs } from '../panels/kit/host'
import { createExecutionClient, type ExecutionClient, type RiskResult } from '../execution/client'
import { replayGuard } from '../execution/order-guard'
import { appFidelity, appSpecFor } from '../execution/replay-hints'
import { serviceLink } from '../connections/sources/service-sources'
import type { RiskActionInput } from '@katanaview/market/wire/trading'
import {
  createLedger,
  type Ledger,
  createMemoryPort,
  type LedgerAction,
  type Account,
  type Batch,
  messageText,
} from '@katanaview/ledger'
import { createTicketPriceInbox, type TicketPrice } from '../panels/kit/order/ticket-price'
import { pickTradeAccount, tradableAccounts } from '../panels/kit/order/trade-accounts'
import { ledgerOutcome, type LedgerOutcome } from '../ledger/outcome'
import { parseHelpAddress } from '../panels/help/help-address'
import { isHelpDoc } from '../panels/help/help-docs'
import { postReveal } from '../panels/help/help-reveal'
import { createLinkBridge, type BridgeMessage, type LinkBridge } from '../panels/kit/link-bridge'
import { createLinkBus, LINK_FLAG } from '../panels/kit/link-bus'
import { createStockPreview } from '../panels/kit/symbol/stock-preview'
import { postDraft } from '../panels/kit/ask-agent'
import { collectPending, createProposals, PENDING_TIMEOUT_MS, stalePending, type PendingItem } from './proposals'
import { placeWithRoom } from './pane/room-for-panel'
import { dockBacktest, reportChart } from './pane/backtest-dock'
import { requestReport } from '../panels/kit/order/report-request'
import { decodeAlertPrefs, sameAlertPrefs, type AlertPrefs } from '../panels/kit/alerts/alert-prefs'
import { decodeSoundSettings, type SoundSettings } from '../panels/kit/alerts/alert-sound'
import { decodeVoicePrefs, sameVoicePrefs, type VoicePrefs } from '../panels/kit/alerts/voice-prefs'
import {
  allowsSound,
  decodeSoundEvents,
  sameSoundEvents,
  type EventChoice,
  type SoundEventId,
} from '../panels/kit/alerts/sound-events'
import {
  applyDrawingToolAction,
  decodeDrawingTools,
  EMPTY_DRAWING_TOOLS,
  type DrawingToolAction,
} from '../panels/kit/drawing/drawing-tools'
import { decodeAppearance, sameAppearance, type Appearance } from '../styles/appearance'
import { DEFAULT_AGENT_REPLY_LANGUAGE, decodeAgentReplyLanguage, type AgentReplyLanguage } from '../i18n/agent-language'
import { ALL_TRANSLATED, decodeTranslateFlags, MESSAGE_CLASSES, type MessageClass } from '../i18n/message-class'
import { DEFAULT_LANGUAGE, INSPECT_LOCALE, decodeLanguage, type Language, type Locale } from '../i18n/locale'
import { decodeTranslationOverrides, setOverride, setOverrides } from '../i18n/overrides'
import { DEFAULT_DISPLAY_ZONE, decodeDisplayZone, parseDisplayZone, type DisplayZone } from '../time/zone'
import { bindHotkey, decodeHotkeyBindings } from '../hotkeys/bindings'
import { decodeCloseMute, type CloseMute } from './close/close-confirm'
import type { HotkeyId } from '../hotkeys/hotkey-table'
import type { AlertAction } from '@katanaview/alerts'
import {
  applySymbolFavoriteAction,
  decodeSymbolFavorites,
  type SymbolFavoriteAction,
} from '../panels/kit/symbol/symbol-favorites'
import { decodeRecentSymbols, recordSymbolChange } from '../panels/kit/symbol/recent-symbols'
import { viewOf } from '../panels/chart/timeframe/go-to'
import { dropLook, requestLook } from '../panels/chart/timeframe/look-request'
import { applyTargetAction, decodeTargets, type TargetAction } from '../panels/kit/order/targets'
import {
  applyWatchlistAction,
  awaitingAddedPrice,
  decodeWatchlists,
  stampAddedPrices,
  type WatchlistAction,
} from '../panels/kit/symbol/watchlists'
import type {
  ActionResult,
  AgentOrigin,
  PanelAction,
  PanelConfig,
  PanelInstance,
  Settings,
  TemplateLibrary,
} from '../panels/kit/types'
import { panelName, specFor } from '../panels/registry'
import { currentSymbol } from './current-symbol'
import { createOpeningSymbols } from './templates/opening-symbol'
import type { OpeningSymbols } from '../panels/kit/host'
import { compactConfig, scriptSources } from './script-archive'
import { editLibrary, readLibrary, SCRIPT_STORAGE_KEY, stageScript, writeLibrary, type Library } from './script-storage'
import { placeNewPanel } from './templates/catalog-drop'
import {
  activeWorkspace,
  isConfig,
  recentWorkspaces,
  addPaneWidget,
  defaultLayout,
  inheritedLink,
  placeWidgetBeside,
  addWorkspace,
  closePane,
  closePaneWidget,
  closeWorkspace,
  restoreWorkspace,
  clonePaneWidget,
  copyPaneToWorkspace,
  decodeWorkspaceState,
  movePanel,
  duplicateWorkspace,
  findWidget,
  focusPane,
  freshLayout,
  groupPeers,
  importWorkspace,
  applyLayoutPreset,
  isolatePane,
  mergePane,
  movePane,
  loadWorkspaceState,
  alignGroupSymbols,
  alignSyncedDrawings,
  drawingOps,
  holdDrawings,
  losesDrawings,
  settleDrawings,
  writeTrialDrawings,
  globalChartsElsewhere,
  stopDrawingSync,
  type DrawingOp,
  stampPlacement,
  renameWorkspace,
  reorderWorkspaces,
  replacePaneWidget,
  selectPaneWidget,
  selectWorkspace,
  localArchive,
  setGroupSymbol,
  setSplitRatio,
  splitPane,
  setDrawingSync,
  setSyncFlag,
  setWorkspaceReplay,
  setWidgetGroup,
  MAX_SYMBOL_LENGTH,
  symbolFits,
  setWidgetSymbol,
  setWidgetSymbolSolo,
  setWorkspaceMarket,
  toggleWorkspaceFavorite,
  togglePaneMaximize,
  togglePinned,
  updateWidget as writeWidget,
  updateWidgetsOfKind,
  type ConsoleWorkspace,
  type DockSide,
  type PaneId,
  type StoragePort,
  type SyncFlags,
  type WorkspaceLayout,
  WORKSPACE_STORAGE_KEY,
  WORKSPACE_VERSION,
  type WorkspaceState,
  writeDrawings,
  receiveGlobalDrawings,
} from './model'
import type { Drawing } from '@katanaview/chart'
import { sharedDrawings } from '../panels/kit/drawing/drawing-scope'
import { presetCount, type LayoutPresetId, type PaneDirection } from './pane/split-tree'
import { heldDiffers, mergeIncoming, mergeOutgoing, withName } from './templates/archive-merge'
import { unfoldMarket } from './templates/trade-panes'
import { createWindowLocks, type WindowLocks } from './window-locks'
import {
  applyMyTemplateAction,
  decodeMyTemplates,
  DEFAULT_TEMPLATE,
  myTemplateWorkspace,
  withFirstScreen,
  WORKSPACE_TEMPLATES,
} from './templates/templates'
import {
  decodeTemplateFavorites,
  decodeTemplateRecents,
  forgetTemplate,
  recordTemplateUse,
  toggleTemplateFavorite,
} from './templates/template-library'
import { buildLayout, type WorkspaceSpec } from './workspace-spec'
import { buildCompareLayout, compareSymbols, type CompareRole } from './compare/compare-layout'
import { comparePeers, unionPeers } from './compare/compare-peers'
import { COMPARE_LINK, COMPARE_PAIR } from '../panels/kit/compare-link'
import { LINK_GROUPS } from '../ui/Led'
import { INTRADAY_AVERAGE, INTRADAY_AVERAGE_PARAMS, INTRADAY_SETTINGS } from '../panels/chart/intraday/intraday-preset'
import { agentOrigin, markAgentWrites, verifyMark, type AgentWriter } from './agent-origin'
import {
  differs,
  EMPTY_HISTORY,
  entryFor,
  record,
  restoredSettings,
  step,
  type History,
  type UndoEntry,
} from './templates/undo'
import { EMPTY_LAYOUT_HISTORY, recordLayout, stepLayout, type LayoutHistory } from './templates/layout-history'
import { applyScriptLibraryAction, MAX_SCRIPT_NAME, type ScriptLibraryAction } from '../analysis/script/library'
import { applyMyToolAction, decodeMyTools, type MyToolAction } from '../analysis/tools'
import { applyUserPageAction, decodeUserPages, type UserPageAction, type UserPageResult } from '../analysis/user-page'
import { applyScreenAction, decodeScreens, type ScreenAction } from '../panels/kit/screens'

export const TEMPLATE_STORAGE_KEY = 'katana.console.templates.v1'
export const PREFS_STORAGE_KEY = 'katana.console.prefs.v1'

type ArchiveStatus = 'invalid' | 'saved' | 'unsaved'

export type ConsoleState = {
  workspace: WorkspaceState
  openingSymbols?: OpeningSymbols
  templates: TemplateLibrary
  prefs: Prefs
  archiveStatus: ArchiveStatus
  /** 看不见的页签上记着的事（#2291，tab-attention.ts）：面板 id → 每类几次。不存档；面板成了当前页或没了就清掉。 */
  attention: TabMarks
  /**
   * 开着设置栏的面板与它看的那一页（一次只有一个，不存档）。snapshot 是打开设置栏那一刻这个面板的设置，
   * 「撤销本次修改」（settingsRevert）把它整份换回来；在栏里换页、换对象不重记。
   */
  settingsDock: { widgetId: string; target: string; snapshot: PanelConfig } | null
  /** 正在试穿的 Agent 改动（决策记录 0037）；没有是 null。 */
  trial: Trial | null
  /** 每个面板还能撤销、重做几步（#696；历史本身在控制器里，不存档）。 */
  history: Record<string, { undo: number; redo: number }>
  /** 每个工作区的布局还能撤销、重做几步（#2278；历史本身在控制器里，不存档）。 */
  layoutHistory: Record<string, { undo: number; redo: number }>
}

/**
 * 试穿（决策记录 0037，改 0018 里 panels 的「先问」）：Agent 改当前工作区的面板，改动立刻画出来但不进存档；
 * 人接受才写进存档，还原（或切走工作区、关掉窗口）回到试穿前。同一时间只有一次试穿，属于一个 Agent、一个工作区。
 */
export type Trial = {
  workspaceId: string
  /** Agent 的授权键（kind:name）。 */
  agent: string
  agentName: string
  /** 试穿以来 Agent 改成功了几次。 */
  changes: number
  /** 新加的和改过的面板（工作台上带标记）。 */
  marked: string[]
  /** Agent 读过的外部内容（数据集编号，#713）：有就是因为它才试穿的，提示条上写出原因。 */
  external?: string[]
}

/** 第一次打开（偏好里还没有 connections）默认连上内置的币安公开行情（#325）；用户在连接窗关掉以后存成 []，之后不再自动打开。 */

/** 个人偏好（跨工作区、跟账户走；后端没有之前存在本机）：指标收藏与最近使用、品种收藏、已连接的数据源、自选列表、价格告警、目标组合、提示音。 */
/** connections 不在存档里（#1688）：由本机服务给，调用方传内存里现有的那份。 */
function loadPrefs(storage: StoragePort, connections: Connection[]): Prefs {
  const empty: Prefs = {
    indicatorFavorites: [],
    symbolFavorites: [],
    indicatorRecents: [],
    recentSymbols: [],
    quickSearchRecents: [],
    timeframeFolds: [],
    customIntervals: [],
    connections,
    datasetSources: {},
    agent: DEFAULT_AGENT,
    agentPermissions: EMPTY_PERMISSIONS,
    watchlists: decodeWatchlists(null),
    alertPrefs: decodeAlertPrefs(null),
    targets: [],
    sound: decodeSoundSettings(null),
    soundEvents: decodeSoundEvents(null),
    voice: decodeVoicePrefs(null),
    appearance: decodeAppearance(null),
    confirmAbove: '',
    nativeBracketAttach: true,
    tradeAccount: '',
    closeMute: null,
    workspaceTourSeen: false,
    displayZone: DEFAULT_DISPLAY_ZONE,
    hotkeys: {},
    language: DEFAULT_LANGUAGE,
    translations: {},
    translate: ALL_TRANSLATED,
    agentReplyLanguage: DEFAULT_AGENT_REPLY_LANGUAGE,
    inspect: false,
    replayTemplates: [],
    indicatorTemplates: [],
    scripts: [],
    myTools: [],
    userPages: [],
    drawingTools: EMPTY_DRAWING_TOOLS,
    symbolNotes: {},
    screens: [],
    workspaceTemplates: [],
    templateFavorites: [],
    templateRecents: {},
  }
  try {
    empty.scripts = readLibrary(storage, PREFS_STORAGE_KEY).scripts
  } catch {
    // 独立脚本库损坏不应重置其他偏好。写库时仍严格读取，避免覆盖损坏的原件。
  }
  try {
    const parsed: unknown = JSON.parse(storage.getItem(PREFS_STORAGE_KEY) ?? '{}')
    // 读盘的值什么都可能是：每个字段按 unknown 取，再过各自的 decode。
    const value = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as Partial<Record<keyof Prefs, unknown>>
    const list = (input: unknown) =>
      Array.isArray(input) ? input.filter((item): item is string => typeof item === 'string').slice(0, 200) : []
    return {
      indicatorFavorites: list(value.indicatorFavorites),
      symbolFavorites: decodeSymbolFavorites(value.symbolFavorites),
      indicatorRecents: list(value.indicatorRecents).slice(0, 20),
      recentSymbols: decodeRecentSymbols(value.recentSymbols),
      quickSearchRecents: list(value.quickSearchRecents).slice(0, MAX_QUICK_SEARCH_RECENTS),
      timeframeFolds: list(value.timeframeFolds),
      customIntervals: list(value.customIntervals).slice(0, MAX_CUSTOM_INTERVALS),
      connections,
      datasetSources: decodeDatasetChoices(value.datasetSources),
      agent: decodeAgentPref(value.agent),
      agentPermissions: decodeAgentPermissions(value.agentPermissions),
      watchlists: decodeWatchlists(value.watchlists),
      alertPrefs: decodeAlertPrefs(value.alertPrefs),
      targets: decodeTargets(value.targets),
      sound: decodeSoundSettings(value.sound),
      soundEvents: decodeSoundEvents(value.soundEvents),
      voice: decodeVoicePrefs(value.voice),
      appearance: decodeAppearance(value.appearance),
      confirmAbove: typeof value.confirmAbove === 'string' ? value.confirmAbove.trim().slice(0, 24) : '',
      nativeBracketAttach: value.nativeBracketAttach !== false,
      tradeAccount: typeof value.tradeAccount === 'string' ? value.tradeAccount.slice(0, 64) : '',
      viewAccount:
        typeof value.viewAccount === 'string' && value.viewAccount.length <= 80 ? value.viewAccount : undefined,
      closeMute: decodeCloseMute(value.closeMute),
      workspaceTourSeen: value.workspaceTourSeen === true,
      tradeBars:
        value.tradeBars && typeof value.tradeBars === 'object' && !Array.isArray(value.tradeBars)
          ? Object.fromEntries(Object.entries(value.tradeBars).map(([id, flags]) => [id, list(flags)]))
          : {},
      displayZone: decodeDisplayZone(value.displayZone),
      hotkeys: decodeHotkeyBindings(value.hotkeys),
      language: decodeLanguage(value.language),
      translations: decodeTranslationOverrides(value.translations),
      translate: decodeTranslateFlags(value.translate),
      agentReplyLanguage: decodeAgentReplyLanguage(value.agentReplyLanguage),
      inspect: value.inspect === true,
      replayTemplates: decodeReplayTemplates(value.replayTemplates),
      indicatorTemplates: decodeIndicatorTemplates(value.indicatorTemplates),
      scripts: empty.scripts,
      myTools: decodeMyTools(value.myTools),
      userPages: decodeUserPages(value.userPages),
      drawingTools: decodeDrawingTools(value.drawingTools),
      symbolNotes: decodeSymbolNotes(value.symbolNotes),
      screens: decodeScreens(value.screens),
      workspaceTemplates: decodeMyTemplates(value.workspaceTemplates),
      templateFavorites: decodeTemplateFavorites(value.templateFavorites),
      templateRecents: decodeTemplateRecents(value.templateRecents),
    }
  } catch {
    return empty
  }
}

function loadTemplates(storage: StoragePort): TemplateLibrary {
  try {
    const value: unknown = JSON.parse(storage.getItem(TEMPLATE_STORAGE_KEY) ?? '{}')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    const out: TemplateLibrary = {}
    for (const [kind, book] of Object.entries(value as Record<string, TemplateLibrary[string]>)) {
      if (!isPanelKind(kind) || !book || typeof book.items !== 'object' || Array.isArray(book.items)) continue
      out[kind] = {
        items: book.items,
        defaultName: typeof book.defaultName === 'string' && book.defaultName in book.items ? book.defaultName : null,
      }
    }
    return out
  } catch {
    return {}
  }
}

const ok = (message?: string): ActionResult => ({ ok: true, ...(message ? { message } : {}) })
const fail = (message: string): ActionResult => ({ ok: false, message })

/**
 * 新加品种等实时行情补加入价最多等多久（fetchAddedPrices）：A 股行情盘中默认 5 秒一轮（设置里可改，ashare/quotes.ts 每轮读一次），
 * 一分钟按默认是 12 轮，够一轮失败后重试几次；收盘后订阅当下就推一次，那时没推的代码之后也不会再推，等满就退。
 */
const ADDED_PRICE_WAIT_MS = 60_000

/**
 * 多窗口（决策记录 0028）：locks 是本窗口持有哪些工作区（同一工作区只在一个窗口打开），bridge 是联动组跨窗口的通道。
 * 不给就是只有这一个窗口（单测；正式入口 main.tsx 给真的）：锁一律拿得到、联动只在本窗口里。
 */
export type WindowPorts = {
  locks?: WindowLocks
  bridge?: LinkBridge
  /** A 股看板稿件的存储（#1802）：不给是只在本次会话里的内存（测试用；正式入口 main.tsx 给的是 IndexedDB 的）。 */
  briefs?: BriefPort
}

/**
 * 交易台账（决策记录 0014）单独成一个运行时：成交多，不放进 ConsoleState；改它只经 controller.ledgerAction。
 * 不给就是只在本次会话里的内存台账（测试用；正式入口 main.tsx 给的是 IndexedDB 的）。
 */
/** 连接动作发给本机服务的口子：动作，加上动作之后的整份列表（PUT 要的是那一行的现状）。 */
export type ConnectionSender = (action: ConnectionAction, after: readonly Connection[]) => void

/** 改一个面板的唯一写入口：撤销、模板、恢复默认这些整份替换的也过 `clearStale`，不会带回已经作废的值（#3460）。 */
const updateWidget: typeof writeWidget = (state, widgetId, change) =>
  writeWidget(state, widgetId, (widget) => {
    const next = change(widget)
    const settings = clearStale(specFor(next.kind), widget.config.settings, next.config.settings)
    return settings === next.config.settings ? next : { ...next, config: { ...next.config, settings } }
  })

export function createConsoleController(
  storage: StoragePort,
  ledger: Ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), log }),
  execution: ExecutionClient = createExecutionClient({
    link: serviceLink.link,
    ledger,
    hints: { specFor: appSpecFor, fidelity: appFidelity },
    guard: replayGuard.guard,
  }),
  {
    locks = createWindowLocks({ manager: null, channel: null }),
    bridge = createLinkBridge(null),
    briefs: briefPort,
  }: WindowPorts = {},
) {
  const ticketPrices = createTicketPriceInbox()
  const prefs = loadPrefs(storage, [])
  const sources = () => {
    try {
      return readLibrary(storage, PREFS_STORAGE_KEY).sources
    } catch {
      return new Map<string, string>()
    }
  }
  const read = loadWorkspaceState(storage, sources())
  const savedTemplates = loadTemplates(storage)
  // 内置模板设置初始视图，个人默认面板模板优先，交易数量和账户沿用工作台。
  function deskPanel(item: PanelInstance, template: string | undefined): PanelInstance {
    if (
      (template === 'quant-research' || template === 'strategy-run') &&
      item.kind === 'chart' &&
      !item.config.template
    ) {
      const spec = specFor(item.kind)
      const minute = setSetting(spec, item.config, 'timeframe', 'M1')
      const config = setSetting(spec, typeof minute === 'string' ? item.config : minute, 'legendTradeButtons', false)
      return typeof config === 'string' ? item : { ...item, config }
    }
    if (template !== 'trading-desk' || item.config.template) return item
    if (item.kind !== 'chart' && item.kind !== 'orderBook') return item
    const spec = specFor(item.kind)
    let config = item.config
    if (item.kind === 'orderBook') {
      const result = applyTemplateAction(spec, emptyBook(), config, {
        type: 'template',
        op: 'preset',
        name: 'KATANA',
      })
      if (typeof result !== 'string') config = result.config
    }
    const settings: Settings = item.kind === 'chart' ? { timeframe: 'H1' } : { ticker: false, flash: false }
    for (const [key, value] of Object.entries(settings)) {
      const next = setSetting(spec, config, key, value)
      if (typeof next !== 'string') config = next
    }
    return { ...item, config }
  }

  // 无存档或存档损坏时按市场套用首屏模板（跨市场和加密用交易，A 股用复盘），只改内存。
  // 存过的工作区原样（不迁移）。面板的初始设置同 newInstance：从这类面板存的模板来。
  const loaded =
    read.status === 'restored'
      ? read
      : {
          ...read,
          state: withFirstScreen(read.state, (kind, template) =>
            deskPanel(
              {
                id: crypto.randomUUID(),
                kind,
                symbol: null,
                group: null,
                config: configForNewPanel(specFor(kind), savedTemplates[kind]),
              },
              template,
            ),
          ),
        }
  // 查看选择仅供账户面板共用，不会反过来切换下单目标。旧存档只认当前工作区已明确选择的账户。
  const previousAccount = activeWorkspace(loaded.state)
    .layout.panes.flatMap((pane) => pane.widgets)
    .find((widget) => widget.kind === 'accounts')?.config.settings.account
  const legacyAccount = prefs.viewAccount === undefined && typeof previousAccount === 'string' ? previousAccount : ''
  prefs.viewAccount ??= legacyAccount
  const alignAccounts = (workspace: WorkspaceState, account: string | undefined) =>
    updateWidgetsOfKind(workspace, 'accounts', (item) => {
      if ((item.config.settings.account ?? '') === (account ?? '')) return item
      // 沿用账户字段的 resetOnChange，仅清掉上个账户的过滤条件，保留页签、时段和列。
      const config = setSetting(specFor('accounts'), item.config, 'account', account ?? '')
      return typeof config === 'string' ? item : { ...item, config }
    })
  replayGuard.bind((panelId) => {
    for (const workspace of store.state.workspace.workspaces)
      for (const pane of workspace.layout.panes)
        for (const widget of pane.widgets) if (widget.id === panelId) return widget.symbol
    return null
  })
  const store = createStore<ConsoleState>({
    workspace: alignGroupSymbols(null, alignAccounts(loaded.state, prefs.viewAccount)),
    templates: savedTemplates,
    prefs,
    archiveStatus: loaded.status === 'invalid' ? 'invalid' : loaded.status === 'restored' ? 'saved' : 'unsaved',
    attention: NO_TAB_MARKS,
    settingsDock: null,
    trial: null,
    history: {},
    layoutHistory: {},
  })
  // A 股看板的稿件（#1802）：取数按个人偏好里现在开着的连接与数据集来源（跟分析组件的 query 同一条路）。
  const briefs = createBriefBook({
    port: briefPort,
    now: clockNow,
    lookup: (dataset) => {
      const { connections, datasetSources } = store.state.prefs
      const provider = datasetProvider(dataset, openSourceIds(connections), datasetSources)
      return provider
        ? { spec: provider.spec, query: (params, signal) => provider.query(dataset, params, signal) }
        : null
    },
  })
  /** 试穿前那个工作区的样子：存档里一直是它，还原就换回它。 */
  let trialBase: ConsoleWorkspace | null = null
  /** 试穿前那个工作区里各面板的撤销历史（#696）：还原试穿时一并换回，试穿的改动不留在撤销栈里。 */
  let trialHistories: Map<string, History> | null = null
  /** 试穿前那个工作区的布局历史（#2278）：还原试穿时一并换回。 */
  let trialLayoutHistory: LayoutHistory | null = null
  /**
   * 试穿中这个工作区要发给别的窗口的联动（换品种、同步周期）：别的窗口收到就改自己的存档，试穿还没接受就不能发出去。
   * 接受时照原样发出，还原时丢掉。十字线这类只在当下有用的联动照常发。
   */
  let heldBroadcasts: BridgeMessage[] = []
  /** 试穿里在全局同步下画、挪、删过的线，接受时依次做到别的工作区；还原时丢掉。 */
  let trialOps: DrawingOp[] = []
  /**
   * 已共用：开始试穿那一刻甲若开着全局同步，甲各品种的全部线 id；没开就是空的。只在开始时算一次。
   * 试穿里打开全局同步时，甲图上不在这里的线算新增；在这里的只由记下的画、挪、删改动。
   */
  let trialShared = new Map<string, Set<string>>()
  /** 试穿期间别的窗口、别的工作区对全局同步线的改动里到过这边的（noteArrived）。接受时补到试穿的工作区上。 */
  let trialArrived: DrawingOp[] = []
  /** 试穿期间这边（人或 Agent）改过试穿工作区的名：别处的名字不盖它。 */
  let trialRenamed = false
  /** 试穿期间各品种全局同步的画图最近一次收到（或写入）的完整列表：下一份来了跟它比出增、改、删。有没有图都记。 */
  let trialSeen = new Map<string, readonly Drawing[]>()
  /** 正在执行的 Agent 写入的身份（asAgent 里设，执行完清掉）；这期间发出去的换品种、换周期带上它（#1266）。 */
  let writingAs: AgentOrigin | null = null
  const broadcast = (workspaceId: string, raw: BridgeMessage) => {
    const message =
      writingAs && (raw.type === 'symbol' || raw.type === 'interval') ? { ...raw, origin: writingAs } : raw
    if (store.state.trial?.workspaceId === workspaceId) heldBroadcasts.push(message)
    else bridge.send(message)
  }

  /** 写进存档的样子：试穿中的工作区换回试穿前的。 */
  const archived = (state: WorkspaceState): WorkspaceState => {
    const trial = store.state.trial
    if (!trial || !trialBase) return state
    const base = trialBase
    return {
      ...state,
      workspaces: state.workspaces.map((workspace) => (workspace.id === trial.workspaceId ? base : workspace)),
    }
  }

  /** 把存档里的样子并进来。试穿中的工作区：别处改过名字的，试穿前那份也跟着改，还原时不写回旧名字。 */
  const mergeSaved = (local: WorkspaceState, received: WorkspaceState, held: ReadonlySet<string>): WorkspaceState => {
    const base = store.state.trial ? trialBase : null
    const merged = mergeIncoming(local, received, held, base && trialRenamed ? base.id : undefined)
    const saved = base && received.workspaces.find((workspace) => workspace.id === base.id)
    if (base && saved) trialBase = withName(base, saved)
    return merged
  }

  /**
   * 本窗口拥有的工作区：持有锁的那几个。没有 Web Locks 的环境谁也不排他，窗口在看的那个算自己的。
   * 合并存档、联动落到哪些面板都以它为准。
   */
  const owned = (): ReadonlySet<string> => {
    const ids = new Set(locks.held())
    if (!locks.supported) ids.add(store.state.workspace.activeWorkspaceId)
    return ids
  }

  /**
   * 最近一次读到或写下的存档原文。写之前存储里还是它，就说明没有别的窗口写过，直接写；不一样才读最新的一份合并，
   * 平时（一个窗口、拖分隔条每帧一次）不用多解码一遍。
   */
  let archiveRaw = ((): string | null => {
    try {
      return storage.getItem(WORKSPACE_STORAGE_KEY)
    } catch {
      return null
    }
  })()

  /**
   * 手动保存、重置存档。存档写不进去过（unsaved）或读不出来（invalid）时，存储里的不可信，把本地整份写进去；
   * 否则只把本窗口拥有的工作区写进存储里最新的那份（写之前的状态当成「除了本窗口拥有的，别的没变」），别的窗口的不动。
   */
  const persistWhole = (): boolean => {
    const local = archived(store.state.workspace)
    const held = owned()
    const reliable = store.state.archiveStatus === 'saved'
    const previous: WorkspaceState = reliable
      ? { ...local, workspaces: local.workspaces.filter((workspace) => !held.has(workspace.id)) }
      : { version: WORKSPACE_VERSION, activeWorkspaceId: '', workspaces: [] }
    return persist(previous, local) !== null
  }

  type ScriptChange = { library: Library; available: Library['sources']; file?: Library['scripts'][number] }

  /**
   * 写存档（决策记录 0028）：存储里的最新存档才是底，把这一次改了的工作区放上去再写回，不拿本地整份去盖别的窗口刚写的。
   * 返回写进去的那份；存储写不进去返回 null。
   */
  const persist = (
    previous: WorkspaceState,
    next: WorkspaceState,
    change?: ScriptChange,
    // 写进去之后内存里该是的样子（合并进来的别窗改动接在它上面）；extra 是要同一次换掉的别的状态。
    local: WorkspaceState = store.state.workspace,
    extra: Partial<ConsoleState> = {},
  ): WorkspaceState | null => {
    try {
      const current = storage.getItem(WORKSPACE_STORAGE_KEY)
      const library = change?.library ?? readLibrary(storage, PREFS_STORAGE_KEY)
      const written =
        current === null || current === archiveRaw
          ? next
          : mergeOutgoing(decodeWorkspaceState(current, library.sources), previous, next)
      const file = change?.file
      const commitId = file ? crypto.randomUUID() : library.commitId
      let raw = localArchive(written, change?.available ?? library.sources, commitId)
      if (file && commitId) stageScript(storage, library, file, commitId, raw)
      storage.setItem(WORKSPACE_STORAGE_KEY, raw)
      if (!change && raw.includes('"scriptVersion":') && storage.getItem(SCRIPT_STORAGE_KEY) !== library.raw) {
        // 另一窗先保存了脚本。只在本次工作区写入仍是最新时改用实际可恢复的版本。
        const latest = readLibrary(storage, PREFS_STORAGE_KEY)
        const checked = localArchive(written, latest.sources, latest.commitId)
        if (checked !== raw && storage.getItem(WORKSPACE_STORAGE_KEY) === raw) {
          storage.setItem(WORKSPACE_STORAGE_KEY, checked)
          raw = checked
        }
      }
      archiveRaw = raw
      if (file) {
        // 既已提交，立即把候选转为库中当前版本，避免迟到的工作区写入抹掉提交号。
        try {
          writeLibrary(
            storage,
            library,
            library.scripts.map((item) => (item.id === file.id ? file : item)),
            raw,
          )
        } catch {
          // 提交号和候选已持久化，下次库写入会合并它们。
        }
      }
      // 合并时带进来了别的窗口刚写的改动：内存也跟上（本窗口持有的仍以本地为准）。只在这一处写回。
      const workspace =
        written === next ? local : alignAccounts(mergeSaved(local, written, owned()), store.state.prefs.viewAccount)
      store.setState((current) => ({ ...current, ...extra, workspace, archiveStatus: 'saved' }))
      return written
    } catch {
      return null
    }
  }

  /** restoredFrom：撤销重做照着的那份布局，画图校准要拿它认「当时同一份」（alignSyncedDrawings）。 */
  const commit = (change: WorkspaceState, scriptChange?: ScriptChange, restoredFrom?: WorkspaceLayout) => {
    const previous = store.state
    if (change === previous.workspace) return
    const before = archived(previous.workspace)
    // 名字只在这一处记：本地的改动都经过 commit，别处写的走 mergeSaved。
    const tried = previous.trial?.workspaceId
    if (tried) {
      const named = (state: WorkspaceState) => {
        const found = state.workspaces.find((workspace) => workspace.id === tried)
        return found && JSON.stringify([found.name, found.autoName])
      }
      if (named(previous.workspace) !== named(change)) trialRenamed = true
    }
    // 这次改动结束了试穿时，「哪些图是新回来的」以还原后的正式布局为准：试穿里关掉的图并不算。
    const { next: changed, formal, send } = leaveTrial(change)
    // 拖动分隔条会逐帧提交，格子没换时不扫描面板。
    const panesChanged = changed.workspaces.some(
      (workspace, index) => workspace.layout.panes !== previous.workspace.workspaces[index]?.layout.panes,
    )
    const grouped = panesChanged
      ? alignGroupSymbols(previous.workspace, alignAccounts(changed, previous.prefs.viewAccount))
      : changed
    // 还在试穿（这次改动没结束它）：试穿中的工作区画图仍不出去。改动可能整个换了工作区对象，这里补挂。
    const trying = store.state.trial
    const held = trying ? holdDrawings(grouped, trying.workspaceId, true) : grouped
    const { state: aligned, send: sendRestored } = panesChanged
      ? calibrate(previous.workspace, formal, held, restoredFrom)
      : { state: held, send: undefined }
    const next = panesChanged ? stampPlacement(previous.workspace, aligned) : aligned
    if (previous.archiveStatus === 'invalid') {
      store.setState((current) => ({ ...current, workspace: next }))
      return
    }
    const outgoing = archived(next)
    const file = scriptChange?.file
    const prefs =
      scriptChange && file
        ? { ...previous.prefs, scripts: scriptChange.library.scripts.map((s) => (s.id === file.id ? file : s)) }
        : previous.prefs
    // 存档里写的是 outgoing（试穿中的工作区换回试穿前），内存里留 next。
    const written = persist(before, outgoing, scriptChange, next, { prefs })
    if (!written) {
      if (scriptChange) return false
      store.setState((current) => ({ ...current, workspace: next, prefs, archiveStatus: 'unsaved' }))
    }
    send?.()
    sendRestored?.()
    return true
  }

  // 「请切到工作区」的听众（requestWorkspace）：显示着工作区的界面登记进来，不进存档、不跨窗口。
  // 返回的 Promise（路由的 navigate）在切换走完（或被后来的切换顶掉）时结束，requestWorkspace 等它再看切过去没有。
  const workspaceRequests = new Set<(id: string) => unknown>()
  // 「画线合不下、绘图同步被关掉了」的听众（onDrawingSyncDropped）：界面弹提示。
  const syncDroppedListeners = new Set<() => void>()
  const update = (change: (current: WorkspaceState) => WorkspaceState, restoredFrom?: WorkspaceLayout): boolean => {
    const current = store.state.workspace
    const next = change(current)
    if (next === current) return false
    commit(next, undefined, restoredFrom)
    return true
  }
  const opening = createOpeningSymbols(
    () => store.state.prefs,
    (ids, status) =>
      store.setState((state) => {
        const openingSymbols = new Map(state.openingSymbols)
        for (const id of ids) {
          if (status) openingSymbols.set(id, status)
          else openingSymbols.delete(id)
        }
        return { ...state, openingSymbols }
      }),
    (id, ids, symbol) =>
      update((state) => {
        const workspace = state.workspaces.find((item) => item.id === id)
        const group = workspace?.layout.panes.flatMap((pane) => pane.widgets.filter((item) => item.group === 'A'))
        if (!group || group.length !== ids.length || group.some((item) => item.symbol || !ids.includes(item.id)))
          return state
        return setGroupSymbol(state, [id], 'A', symbol)
      }),
  )
  /**
   * 格子的拆分、合并、上下左右换位（movePane / mergePane / splitPane）写布局只走这一处（#2295），都记进布局历史、能撤销（#2283）。
   */
  const updatePaneLayout = (workspaceId: string, change: (current: WorkspaceState) => WorkspaceState): boolean =>
    updateLayoutRecorded(workspaceId, change)

  const endTrial = (verb: string, accepted = false) => {
    const trial = store.state.trial
    if (!trial) return
    trialBase = null
    if (!accepted && trialHistories) {
      const workspace = store.state.workspace.workspaces.find((item) => item.id === trial.workspaceId)
      const ids = new Set([...trialHistories.keys(), ...(workspace ? widgetIds(workspace) : [])])
      for (const id of ids) setHistory(id, trialHistories.get(id) ?? EMPTY_HISTORY)
    }
    if (!accepted && trialLayoutHistory) setLayoutHistory(trial.workspaceId, trialLayoutHistory)
    trialLayoutHistory = null
    trialHistories = null
    trialOps = []
    trialArrived = []
    trialRenamed = false
    store.setState((current) => ({
      ...current,
      trial: null,
      workspace: holdDrawings(current.workspace, trial.workspaceId, false),
    }))
    const held = heldBroadcasts
    heldBroadcasts = []
    // 画图消息不照原样发：试穿里的那几份还没跟别的工作区合，接受时按合好的结果发（acceptTrial）。
    if (accepted) for (const message of held) if (message.type !== 'drawings') bridge.send(message)
    log.info('agent', `${verb} Agent ${trial.agentName} 的试穿（${trial.changes} 处）`)
  }

  /** 叠进同一次试穿时，读过的外部内容取并集。 */
  const mergeExternal = (had: string[] | undefined, more: string[] | undefined) => {
    const all = [...new Set([...(had ?? []), ...(more ?? [])])]
    return all.length > 0 ? { external: all } : {}
  }

  /**
   * 恢复、导入、试穿还原都从这里对齐绘图同步范围（alignSyncedDrawings）。合不下时那边关掉了同步，这里告诉人一声。
   */
  function alignDrawings(previous: WorkspaceState, next: WorkspaceState, restoredFrom?: WorkspaceLayout) {
    const aligned = alignSyncedDrawings(previous, next, restoredFrom)
    if (aligned.workspaces.some((workspace, index) => workspace.drawingSync !== next.workspaces[index]?.drawingSync))
      for (const listener of syncDroppedListeners) listener()
    return aligned
  }

  /**
   * 把试穿中的工作区换回试穿前。试穿期间画的线可能已经跟着全局同步落到别的工作区，换回来的图是旧的那份，
   * 所以它们按「刚回来的图」对齐一次。
   */
  /**
   * 试穿收尾时结算全局同步的图（settleDrawings，全有或全无）。放不下时跟平时恢复一样：回来的工作区
   * （returning）关掉全局同步并提示，各图的线原样留着。
   */
  function alignOrLeave(state: WorkspaceState, returning: readonly string[]) {
    const result = settleDrawings(state)
    switch (result.kind) {
      case 'none':
        return { state, changed: [] as string[], left: false }
      case 'settled':
        return { state: result.state, changed: result.changed, left: false }
      case 'overflow':
      case 'lost':
        for (const listener of syncDroppedListeners) listener()
        return { state: returning.reduce(stopDrawingSync, state), changed: [] as string[], left: true }
    }
  }

  function withoutTrial(state: WorkspaceState, workspaceId: string, base: ConsoleWorkspace) {
    const swap = (item: ConsoleWorkspace) => (item.id === workspaceId ? base : item)
    const reverted = { ...state, workspaces: state.workspaces.map(swap) }
    // 全局同步的 base 一直在收别处的画图，不是旧快照：只补缺的线，各图已有的坐标不动。按布局同步的照旧校准。
    if (base.drawingSync === 'global') return alignOrLeave(reverted, [workspaceId])
    const others = { ...state, workspaces: state.workspaces.filter((item) => item.id !== workspaceId) }
    return { state: alignDrawings(others, reverted, base.layout), changed: [] as string[] }
  }

  /**
   * 切走了试穿中的工作区（或删了它）：试穿还原。next 是还原后接上这次改动的结果，formal 是还原后、改动前的正式状态。
   * 这次改动没碰过的工作区取还原时对齐过的那份。
   */
  function leaveTrial(next: WorkspaceState): {
    next: WorkspaceState
    formal: WorkspaceState
    send?: () => void
  } {
    const current = store.state.workspace
    const trial = store.state.trial
    if (!trial || next.activeWorkspaceId === trial.workspaceId) return { next, formal: current }
    const base = trialBase
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 只写进日志的动词，日志不翻
    endTrial('切走了工作区，还原了')
    if (!base) return { next, formal: current }
    const { state: formal, changed } = withoutTrial(current, trial.workspaceId, base)
    const workspaces = next.workspaces.map((item) =>
      item.id === trial.workspaceId || current.workspaces.includes(item)
        ? (formal.workspaces.find((other) => other.id === item.id) ?? item)
        : item,
    )
    return { next: { ...next, workspaces }, formal, send: () => sendShared(trial.workspaceId, changed) }
  }

  /**
   * Agent 试穿一次改动：run 照常经 panelAction / addWidget 改工作区，只是存档里那个工作区停在试穿前。
   * 只试穿当前工作区；已有别的 Agent 或别的工作区在试穿时返回 null，调用方改走待确认。
   */
  const tryOn = (
    who: { agent: string; agentName: string; workspaceId: string; external?: string[] },
    run: () => ActionResult & { widgetId?: string; ids?: string[] },
    widgetId?: string,
  ): (ActionResult & { widgetId?: string; ids?: string[] }) | null => {
    const current = store.state.trial
    if (current ? current.agent !== who.agent || current.workspaceId !== who.workspaceId : false) return null
    // 开试穿前后的样子：一步都没改成时原样放回（连对象都是原来那个）。
    let opened: { before: WorkspaceState; held: WorkspaceState } | null = null
    if (!current) {
      if (who.workspaceId !== store.state.workspace.activeWorkspaceId) return null
      const base = store.state.workspace.workspaces.find((workspace) => workspace.id === who.workspaceId)
      if (!base) return null
      trialBase = base
      const before = store.state.workspace
      trialHistories = new Map(widgetIds(base).map((id) => [id, histories.get(id) ?? EMPTY_HISTORY]))
      trialLayoutHistory = layoutHistories.get(base.id) ?? EMPTY_LAYOUT_HISTORY
      const lines = base.drawingSync === 'global' ? drawnIn(base) : []
      trialShared = new Map(lines.map(([symbol, list]) => [symbol, new Set(list.map((drawing) => drawing.id))]))
      // 别处全局图眼下的线，加自己正式布局里的：同一条以后者为准。
      const everywhere = new Map<string, Map<string, Drawing>>()
      const elsewhere = globalChartsElsewhere(store.state.workspace, base.id).flatMap((widget) =>
        Object.entries(widget.drawings ?? {}),
      )
      for (const [symbol, list] of [...elsewhere, ...lines]) {
        const all = everywhere.get(symbol) ?? new Map<string, Drawing>()
        for (const drawing of list) all.set(drawing.id, drawing)
        everywhere.set(symbol, all)
      }
      trialSeen = new Map([...everywhere].map(([symbol, all]) => [symbol, [...all.values()]]))
      store.setState((state) => ({
        ...state,
        trial: { ...who, changes: 0, marked: [] },
        workspace: holdDrawings(state.workspace, base.id, true),
      }))
      opened = { before, held: store.state.workspace }
    }
    const result = run()
    const trial = store.state.trial
    if (!trial) return result
    if (!result.ok) {
      if (trial.changes === 0) {
        const untouched = opened && store.state.workspace === opened.held ? opened.before : null
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 只写进日志的动词，日志不翻
        endTrial('没改成，结束了')
        // run 什么都没动：放回原来那个对象，不留一份内容相同的新对象。
        if (untouched) store.setState((state) => ({ ...state, workspace: untouched }))
      }
      return result
    }
    const marks = result.ids ?? [result.widgetId ?? widgetId].filter((id): id is string => !!id)
    store.setState((state) => ({
      ...state,
      trial: {
        ...trial,
        changes: trial.changes + 1,
        marked: [...trial.marked, ...marks.filter((id) => !trial.marked.includes(id))],
        ...mergeExternal(trial.external, who.external),
      },
    }))
    return result
  }

  /** 一个工作区里画过线的品种与各自的线（同步时各图相同，不同步时逐图列出）。 */
  const drawnIn = (workspace: ConsoleWorkspace) =>
    workspace.layout.panes.flatMap((pane) => pane.widgets).flatMap((widget) => Object.entries(widget.drawings ?? {}))

  /**
   * 试穿中的工作区打开全局同步：开之前它图上（own）不在「已共用」里的线记成新增，接受时给别处。
   * 同一个 id 各图坐标不同时以排在前面的图为准。
   */
  function joinedInTrial(workspaceId: string, own: ConsoleWorkspace) {
    if (store.state.trial?.workspaceId !== workspaceId) return
    const seen = new Set<string>()
    for (const [symbol, list] of drawnIn(own)) {
      const added = list.filter((drawing) => {
        const key = `${symbol} ${drawing.id}`
        if (seen.has(key) || trialShared.get(symbol)?.has(drawing.id)) return false
        seen.add(key)
        return true
      })
      trialOps.push(...drawingOps(symbol, [], added))
    }
  }

  /**
   * 版面变了之后的画图校准（alignDrawings）。试穿中恢复、导入了工作区时多一步：试穿的工作区隔离着不参与，
   * 重开页面又直接丢掉试穿，所以当场再和它的正式布局对齐。两步都在副本上算完：任何一步合不下就整个不要，
   * 各图原样留着，只关掉回来那个工作区的同步，提示一次。
   */
  function calibrate(
    before: WorkspaceState,
    formal: WorkspaceState,
    held: WorkspaceState,
    restoredFrom?: WorkspaceLayout,
  ): { state: WorkspaceState; send?: () => void } {
    const trial = store.state.trial
    const base = trialBase
    const had = new Set(before.workspaces.map((workspace) => workspace.id))
    const returning = held.workspaces.filter((workspace) => !had.has(workspace.id)).map((workspace) => workspace.id)
    if (!trial || !base || returning.length === 0) return { state: alignDrawings(formal, held, restoredFrom) }
    const merged = alignSyncedDrawings(formal, held, restoredFrom)
    // 这一步就合不下的话，它已经自己关掉了回来那个的同步，各图没动。
    if (merged.workspaces.some((workspace, index) => workspace.drawingSync !== held.workspaces[index]?.drawingSync)) {
      for (const listener of syncDroppedListeners) listener()
      return { state: merged }
    }
    const aligned = alignOrLeave(archived(merged), returning)
    if (aligned.left) return { state: returning.reduce(stopDrawingSync, held) }
    if (aligned.changed.length === 0) return { state: merged }
    const whole = new Map(aligned.state.workspaces.map((workspace) => [workspace.id, workspace]))
    const grown = whole.get(trial.workspaceId) ?? base
    // 恢复、导入的工作区带来的线也算别处到的。
    for (const [symbol, list] of drawnIn(grown)) {
      const had = drawnIn(base).find(([drawn]) => drawn === symbol)?.[1] ?? []
      const added = drawingOps(symbol, had, list)
      trialArrived.push(...added)
      const seen = new Map((trialSeen.get(symbol) ?? []).map((drawing) => [drawing.id, drawing]))
      for (const op of added) if (op.drawing) seen.set(op.id, op.drawing)
      trialSeen.set(symbol, [...seen.values()])
    }
    trialBase = grown
    const workspaces = merged.workspaces.map((item) => (item.id === trial.workspaceId ? item : whole.get(item.id)!))
    return { state: { ...merged, workspaces }, send: () => sendShared(trial.workspaceId, aligned.changed) }
  }

  /**
   * 接受试穿时画图落在哪：state 是结果，symbols 是要告诉别的窗口的品种。别处放不下时一张都不动、不广播，
   * 步骤只留在试穿工作区自己的图上，它退出全局同步，提示一次。自己也没处放（图关掉了、放不下）返回 null，
   * 这次不接受。
   */
  function settleAccept(
    current: WorkspaceState,
    base: ConsoleWorkspace,
    ops: readonly DrawingOp[],
  ): { state: WorkspaceState; symbols: string[] } | null {
    const trial = { workspaceId: base.id, arrived: trialArrived }
    const result = settleDrawings(current, ops, trial)
    switch (result.kind) {
      case 'none':
        return { state: current, symbols: [] }
      case 'settled': {
        const lines = (state: WorkspaceState, symbol: string) =>
          JSON.stringify(globalChartsElsewhere(state, base.id).map((widget) => widget.drawings?.[symbol]))
        return {
          state: result.state,
          symbols: result.changed.filter((symbol) => lines(current, symbol) !== lines(result.state, symbol)),
        }
      }
      case 'lost':
        return null
      case 'overflow': {
        const own = writeTrialDrawings(current, trial, ops)
        if (!own || losesDrawings(current, own, ops, trial)) return null
        for (const listener of syncDroppedListeners) listener()
        return { state: stopDrawingSync(own, base.id), symbols: [] }
      }
    }
  }

  /** 存档写好、和别的窗口的改动并完之后，把这些品种眼下的线发给别的窗口（广播只能发整份）。 */
  function sendShared(workspaceId: string, symbols: readonly string[]) {
    const charts = globalChartsElsewhere(store.state.workspace, workspaceId)
    for (const symbol of symbols) {
      const lines = new Map<string, Drawing>()
      for (const widget of charts)
        for (const drawing of widget.drawings?.[symbol] ?? [])
          if (!lines.has(drawing.id)) lines.set(drawing.id, drawing)
      bridge.send({ type: 'drawings', symbol, drawings: [...lines.values()] })
    }
  }

  /** 画线没处放、接受不了时告诉人怎么办。 */
  function whyNotAccepted(state: WorkspaceState, workspaceId: string) {
    const workspace = state.workspaces.find((item) => item.id === workspaceId)
    const widgets = workspace?.layout.panes.flatMap((pane) => pane.widgets) ?? []
    if (!widgets.some((widget) => widget.kind === 'chart')) return t`这个工作区没有图可以放新画的线，先加一张图再接受`
    if (workspace?.drawingSync !== 'global')
      return t`新画的线没处放：打开这个工作区的全局画图同步，或删掉一些线，再接受`
    return t`画线太多放不下，先删掉一些再接受`
  }

  /** 人接受试穿：现在的样子写进存档。 */
  const acceptTrial = (): ActionResult => {
    if (!store.state.trial) return fail(t`没有在试穿的改动`)
    // 先收下别的窗口最新写的（它们的广播可能还没到）。读不到就先不接受：没有最新的线不能往外写。
    let latest: string | null
    try {
      latest = storage.getItem(WORKSPACE_STORAGE_KEY)
    } catch {
      return fail(t`读不到存档，稍后再接受一次`)
    }
    receiveArchive(latest)
    const previous = archived(store.state.workspace)
    const base = trialBase
    // 画图的结果先算好：放不下又没处放时不接受，留在试穿里。
    const unheld = holdDrawings(store.state.workspace, store.state.trial.workspaceId, false)
    const settled = base ? settleAccept(unheld, base, trialOps) : null
    if (base && !settled) return fail(whyNotAccepted(unheld, base.id))
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 只写进日志的动词，日志不翻
    endTrial('接受了', true)
    if (settled) store.setState((state) => ({ ...state, workspace: settled.state }))
    // 存档读不出来时不写（跟 commit 一样）：原来那份要留到人在设置里明确重置。
    if (store.state.archiveStatus !== 'invalid' && !persist(previous, store.state.workspace))
      store.setState((c) => ({ ...c, archiveStatus: 'unsaved' }))
    if (base && settled) sendShared(base.id, settled.symbols)
    return ok()
  }

  /** 人还原试穿：那个工作区换回试穿前（存档里本来就是它）。 */
  const revertTrial = (): ActionResult => {
    const trial = store.state.trial
    if (!trial) return fail(t`没有在试穿的改动`)
    const base = trialBase
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 只写进日志的动词，日志不翻
    endTrial('还原了')
    if (base) {
      const current = store.state.workspace
      const { state: reverted, changed } = withoutTrial(current, trial.workspaceId, base)
      // 先换成存档里现在的样子，对齐带来的改动再按普通改动写进存档。
      const swap = (workspace: ConsoleWorkspace) => (workspace.id === trial.workspaceId ? base : workspace)
      store.setState((state) => ({ ...state, workspace: { ...current, workspaces: current.workspaces.map(swap) } }))
      commit(reverted)
      sendShared(trial.workspaceId, changed)
    }
    return ok()
  }

  const commitTemplates = (templates: TemplateLibrary) => {
    try {
      storage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(templates))
    } catch {
      /* 存储不可用时仍在本次会话内生效 */
    }
    store.setState((current) => ({ ...current, templates }))
  }

  /**
   * 改个人偏好一律从存储里现读一份再改：别的标签页刚写的（新建的告警、判定记进来的触发、静音）还没通过存储事件传到这边时，
   * 拿内存里的旧份去改会把它盖掉。存储读不到时就是内存里那份。
   */
  const freshPrefs = (): Prefs => {
    try {
      if (storage.getItem(PREFS_STORAGE_KEY) !== null || storage.getItem(SCRIPT_STORAGE_KEY) !== null) {
        const next = loadPrefs(storage, store.state.prefs.connections)
        next.viewAccount ??= store.state.prefs.viewAccount
        return next
      }
    } catch {
      /* 存储不可用 */
    }
    return store.state.prefs
  }

  // 查看选择只写偏好，避免把其他窗口正在编辑的工作区一并写回。
  const applyPrefs = (prefs: Prefs) =>
    store.setState((current) => ({
      ...current,
      prefs,
      workspace:
        prefs.viewAccount === current.prefs.viewAccount
          ? current.workspace
          : alignAccounts(current.workspace, prefs.viewAccount),
    }))

  const commitPrefs = (prefs: Prefs) => {
    try {
      // 连接列表在本机服务里，不进浏览器存档（#1688）
      const { connections: _service, scripts, ...persisted } = prefs
      // 首次写入独立库前保留旧稿，之后普通偏好写入不再携带脚本。
      const legacy = storage.getItem(SCRIPT_STORAGE_KEY) === null && scripts.length ? { scripts } : {}
      storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ ...persisted, ...legacy }))
    } catch {
      /* 本次会话仍可使用偏好 */
    }
    applyPrefs(prefs)
  }

  let connectionSender: ConnectionSender | null = null

  /**
   * 连接列表的唯一修改入口（连接窗的添加、设置、连接 / 断开、删除，#1458）；密钥不经这里。
   * 列表在本机服务里（#1688）：先在内存里照动作改一份（界面立刻看到），再交给 sender 发给服务；服务的回答会整份换掉内存里的。
   * 没连上服务（没有 sender）就不改：浏览器里不另存一份。
   */
  const changeConnections = (action: ConnectionAction, announce: boolean): ActionResult => {
    if (!connectionSender) return fail(t`没有连上本机服务：连接存在本机服务里，先启动或连上它`)
    const result = applyConnectionAction(store.state.prefs.connections, action)
    if (!result.ok) return fail(result.message)
    store.setState((current) => ({ ...current, prefs: { ...current.prefs, connections: result.connections } }))
    connectionSender(action, result.connections)
    if (!announce) return ok()
    if (action.type === 'setOn') {
      const found = result.connections.find((item) => item.id === action.id)
      // 重新打开的数据源不留着上次的请求失败，等这次请求的结果。
      if (found && action.on) sourceHealth.ok(found.provider)
      log.info('connections.data', `${action.on ? '连接' : '断开'}连接：${found?.name ?? action.id}`)
    } else
      log.info(
        'connections.data',
        `连接列表：${action.type} ${action.type === 'add' ? action.connection.id : action.id}`,
      )
    return ok()
  }
  const connectionAction = (action: ConnectionAction) => changeConnections(action, true)

  const watchlistAction = (action: WatchlistAction): ActionResult => {
    const prefs = freshPrefs()
    // 加进列表时盖上此刻（#2168，加入日与加入以来涨幅）；加入价等实时行情到了再补（fetchAddedPrices）。
    const at = Date.now()
    const { lists, result } = applyWatchlistAction(
      prefs.watchlists,
      action,
      () => `w-${crypto.randomUUID().slice(0, 8)}`,
      { at },
    )
    if (lists !== prefs.watchlists) {
      commitPrefs({ ...prefs, watchlists: lists })
      fetchAddedPrices(awaitingAddedPrice(lists, at), at)
    }
    return result
  }

  /**
   * 新加品种的加入价取实时行情的现价（#2168 审查）：品种目录里的价不能用，A 股目录是上一个交易日盘后包的收盘（昨收），
   * 盘中加进来的基准就错了。向品种的实时数据源订阅（订阅时先推一次现在的，source-types.ts 的约定），每次推送把到了价的
   * 写进 at 这一刻新加的条目；组里每个都有价了、行情中断、等满 ADDED_PRICE_WAIT_MS、或工作区卸载时退订（#2180 复审：
   * 只等第一批的话，分批取价时后面那批、或一个都不推的代码，要么永远没价、要么订阅永远不退）。没有实时数据源（没连接）的只有加入时间。
   */
  const addedPriceStops = new Set<() => void>()
  const fetchAddedPrices = (refs: readonly string[], at: number) => {
    const connections = openSourceIds(freshPrefs().connections)
    const groups = new Map<DataSource, string[]>()
    for (const ref of refs) {
      const source = liveSourceFor(ref, connections)
      if (source) groups.set(source, [...(groups.get(source) ?? []), ref])
    }
    for (const [source, group] of groups) {
      const waiting = new Set(group)
      let done = false
      let stop: (() => void) | null = null
      const finish = () => {
        if (done && !stop) return
        done = true
        clearTimeout(timer)
        addedPriceStops.delete(finish)
        // 先置空再退：退订若同步回调 onStatus(false) 重入这里，就被上面挡住，不会退两次。
        const unsubscribe = stop
        stop = null
        unsubscribe?.()
      }
      const timer = setTimeout(finish, ADDED_PRICE_WAIT_MS)
      addedPriceStops.add(finish)
      stop = source.subscribeQuotes(
        group,
        (quotes) => {
          if (done) return
          // 价不是正数的不算到了（停牌、盘前没成交，stampAddedPrices 也不收），接着等下一轮。
          const prices = new Map(
            [...waiting].flatMap((ref) => {
              const last = quotes.get(ref)?.last
              return last !== undefined && last > 0 ? [[ref, last] as const] : []
            }),
          )
          if (prices.size === 0) return
          for (const ref of prices.keys()) waiting.delete(ref)
          const current = freshPrefs()
          const stamped = stampAddedPrices(current.watchlists, at, prices)
          if (stamped !== current.watchlists) commitPrefs({ ...current, watchlists: stamped })
          if (waiting.size === 0) finish()
        },
        (live) => {
          if (!live) finish()
        },
      )
      // 数据源在订阅当下就推完了（同步）：那时 stop 还没拿到，这里补退。
      if (done) {
        stop()
        stop = null
      }
    }
  }

  /**
   * 从没有数据源到连上第一个：自选一个品种都没有，就用这个数据源自己的主要品种填第一张列表（首屏不留空列）。
   * 目录取回来时再看一遍：这段时间里用户自己加了品种、或已经断开，就不动。只在这一刻做，用户清空自选后不会被反复填回来
   * （清空后再从零连一次会填，这是接受的）。
   */
  const seedEmptyWatchlist = async (sourceId: string) => {
    const source = sourceById(sourceId)
    const empty = (prefs: Prefs) => prefs.watchlists.every((list) => list.items.length === 0)
    if (!source || !empty(freshPrefs())) return
    try {
      const { instruments, quotes } = await source.directory()
      const prefs = freshPrefs()
      if (!openSourceIds(prefs.connections).includes(sourceId) || !empty(prefs) || prefs.watchlists.length === 0) return
      const symbols = mainInstruments(instruments, quotes)
      if (symbols.length > 0) watchlistAction({ type: 'add', list: prefs.watchlists[0].id, symbols })
    } catch {
      /* 目录取不到就不填；面板自己会显示取失败的空态 */
    }
  }

  const proposals = createProposals()
  const pendingList = (): PendingItem[] =>
    collectPending(
      proposals.store.state.items,
      execution.store.state.pending,
      ledger.query({ kind: 'batches', limit: 10_000 }) as Batch[],
    )
  const decidePending = async (id: string, decision: 'accept' | 'reject', reason?: string): Promise<ActionResult> => {
    const cut = id.indexOf(':')
    const kind = id.slice(0, cut)
    const rawId = id.slice(cut + 1)
    const accept = decision === 'accept'
    if (kind === 'action') return accept ? proposals.accept(rawId) : proposals.reject(rawId, reason)
    if (kind === 'order') {
      // 订单在服务里：接受时锁、账户、场所、风控全部重新判，结果是服务的回答
      log.info('agent', `待确认 ${id}：${decision} 已请求`)
      const result = accept ? await execution.acceptPending(rawId) : await execution.rejectPending(rawId, reason)
      if (result.ok) log.info('agent', `待确认 ${id}：${decision} 已收到网关回执`)
      else log.warn('agent', `待确认 ${id}：${decision} 未完成（${result.code}）`)
      return result.ok ? ok(accept ? (result.message ?? t`已下单`) : undefined) : fail(result.message)
    }
    if (kind === 'batch') {
      const result = ledgerOutcome(
        ledger.action({ type: accept ? 'batch.accept' : 'batch.reject', batch: rawId }, 'ui'),
      )
      return result.ok ? ok(result.message) : fail(result.message)
    }
    return fail(t`没有这条待确认`)
  }

  /**
   * 权限收回 / Agent 被删时：这个 Agent 在这些资源上还在等的待确认，三处一并拒绝（决策记录 0018）。
   * 只按 Agent 的授权键筛（订单的 agent、批次的 agent），别的 Agent 和人自己的不动；订单走 Gateway 的 rejectPending，
   * 批次走 ledger 的 batch.reject，不直接改状态。
   */
  const rejectRevoked = (key: string, resources: readonly Resource[], reason: string) => {
    proposals.rejectWhere(key, resources, reason)
    if (resources.includes('panels') && store.state.trial?.agent === key) revertTrial()
    if (resources.includes('orders')) {
      // 队列在服务里，拒绝是发给服务的命令；失败了（服务没连上）记日志，待确认的订单留在队列里等人处理
      for (const item of execution.store.state.pending) {
        if (item.state !== 'pending' || item.agent !== key) continue
        void execution.rejectPending(item.id, reason).then((result) => {
          if (!result.ok) log.warn('agent', `权限被收回，但待确认的订单没能拒绝：${result.message}`)
        })
      }
    }
    if (resources.includes('ledgerWrite')) {
      for (const batch of ledger.queryAll({ kind: 'batches' }) as Batch[]) {
        if (batch.origin === 'agent' && batch.state === 'pending' && batch.agent === key) {
          const result = ledger.action({ type: 'batch.reject', batch: batch.id }, 'ui')
          if (!result.ok) log.warn('agent', `权限被收回，但待确认的补录批次没能拒绝：${messageText(result.message)}`)
        }
      }
    }
  }

  const hasWorkspace = (id: string) => store.state.workspace.workspaces.some((item) => item.id === id)

  const newInstance = (kind: PanelKind): PanelInstance => ({
    id: crypto.randomUUID(),
    kind,
    symbol: null,
    group: null,
    config: configForNewPanel(specFor(kind), store.state.templates[kind]),
  })

  /** 新面板，再逐项套上初始设置（过面板自己的校验）；有一项不合法是 null。 */
  const newInstanceWith = (kind: PanelKind, settings: Settings): PanelInstance | null => {
    const spec = specFor(kind)
    let instance = newInstance(kind)
    for (const [key, value] of Object.entries(settings)) {
      const config = setSetting(spec, instance.config, key, value)
      if (typeof config === 'string') return null
      instance = { ...instance, config }
    }
    return instance
  }

  /** 当前工作区已有这种面板就切到它，没有就加到焦点窗格；返回面板 id，放不下是 null。 */
  const focusOrAddWidget = (kind: PanelKind): string | null => {
    const workspace = activeWorkspace(store.state.workspace)
    for (const pane of workspace.layout.panes) {
      const index = pane.widgets.findIndex((widget) => widget.kind === kind && !widget.config.settings.todayView)
      if (index < 0) continue
      // 别的窗格被最大化着：先还原，不然切过去了也看不见。
      const maximized = workspace.layout.maximizedPaneId
      if (maximized !== null && maximized !== pane.id)
        update((current) => togglePaneMaximize(current, workspace.id, maximized))
      update((current) => selectPaneWidget(current, workspace.id, pane.id, index))
      return pane.widgets[index].id
    }
    const instance = newInstance(kind)
    return update((current) => addPaneWidget(current, workspace.id, workspace.layout.focusedPaneId, instance))
      ? instance.id
      : null
  }

  const created = (next: WorkspaceState, id: string): string | null => {
    if (next === store.state.workspace) return null
    commit(next)
    return id
  }

  const workspaceName = (id: string) => {
    const found = store.state.workspace.workspaces.find((item) => item.id === id)
    return found ? displayName(found) : id
  }
  /** 工作区的新建、克隆、导入记一条日志（照 ATAS X 的 Logs，#235）。 */
  const logCreated = (id: string | null, verb: string): string | null => {
    if (id) log.info('workspace', `${verb}工作区：${workspaceName(id)}`)
    return id
  }

  /**
   * Agent 的写入（#712）：照常执行，成功了再比较写入前后这个工作区，给 Agent 做的面板、图层、分析工具打上「Agent · 未核对」
   * （规则见 agent-origin.ts）。by 只由 agent/ops.ts 按 gate.ts 给的授权键传，界面的写入不带，原样执行。
   */
  const asAgent = <R extends { ok: boolean }>(
    by: AgentWriter | undefined,
    workspaceId: string | undefined,
    run: () => R,
  ): R => {
    if (!by || !workspaceId) return run()
    const before = store.state.workspace
    const origin = agentOrigin(by)
    writingAs = origin
    let result: R
    try {
      result = run()
    } finally {
      writingAs = null
    }
    if (result.ok) update((current) => markAgentWrites(before, current, workspaceId, origin))
    return result
  }

  // 页签上的记号（#2291）：面板成了它那一格的当前页（不管是点的、拖的、关掉旁边的还是 Agent 换的）或没了，就清掉。
  let markedFor: WorkspaceState | null = null
  const stopMarkPruning = store.subscribe(() => {
    const { workspace, attention } = store.state
    if (workspace === markedFor) return
    markedFor = workspace
    const kept = pruneMarks(attention, workspace)
    if (kept !== attention) store.setState((current) => ({ ...current, attention: kept }))
  })

  // 撤销与重做（#696，做法见 undo.ts）：每个面板一份历史，记在这里；动作改成了才记，换品种、周期不记。
  const histories = new Map<string, History>()
  const setHistory = (widgetId: string, history: History) => {
    histories.set(widgetId, history)
    const depth = { undo: history.undo.length, redo: history.redo.length }
    const known = store.state.history[widgetId]
    if (known?.undo !== depth.undo || known.redo !== depth.redo)
      store.setState((current) => ({ ...current, history: { ...current.history, [widgetId]: depth } }))
  }
  const widgetIds = (workspace: ConsoleWorkspace) =>
    workspace.layout.panes.flatMap((pane) => pane.widgets.map((widget) => widget.id))
  /** 面板没了（关掉、删工作区、还原试穿、别的窗口删的）：它的撤销历史和计数一起丢掉。 */
  let prunedFor: WorkspaceState | null = null
  const stopPruning = store.subscribe(() => {
    const workspace = store.state.workspace
    if (histories.size === 0 || workspace === prunedFor) return
    prunedFor = workspace
    const alive = new Set(workspace.workspaces.flatMap(widgetIds))
    const gone = [...histories.keys()].filter((id) => !alive.has(id))
    if (gone.length === 0) return
    for (const id of gone) histories.delete(id)
    store.setState((current) => ({
      ...current,
      history: Object.fromEntries(Object.entries(current.history).filter(([id]) => alive.has(id))),
    }))
  })
  // 挂载前一旦换过账户、品种或联动组，即使切回来也不能再填旧价格。
  const stopTicketPruning = store.subscribe(ticketPrices.prune)
  // 布局的撤销与重做（#2278，做法见 layout-history.ts）：每个工作区一份历史，记在这里，不存档；布局改成了才记。
  const layoutHistories = new Map<string, LayoutHistory>()
  const setLayoutHistory = (workspaceId: string, history: LayoutHistory) => {
    layoutHistories.set(workspaceId, history)
    const depth = { undo: history.undo.length, redo: history.redo.length }
    const known = store.state.layoutHistory[workspaceId]
    if (known?.undo !== depth.undo || known.redo !== depth.redo)
      store.setState((current) => ({ ...current, layoutHistory: { ...current.layoutHistory, [workspaceId]: depth } }))
  }
  const layoutOf = (workspaceId: string) =>
    store.state.workspace.workspaces.find((workspace) => workspace.id === workspaceId)?.layout
  /** 改布局并记一步（key 见 recordLayout：拖分割线一秒内算一步）。返回改没改成。 */
  const updateLayoutRecorded = (
    workspaceId: string,
    change: (current: WorkspaceState) => WorkspaceState,
    key = '',
  ): boolean => {
    const before = layoutOf(workspaceId)
    const changed = update(change)
    const after = layoutOf(workspaceId)
    if (changed && before && after && after !== before) {
      const history = layoutHistories.get(workspaceId) ?? EMPTY_LAYOUT_HISTORY
      setLayoutHistory(workspaceId, recordLayout(history, before, key, Date.now()))
    }
    return changed
  }
  /** 把这个工作区的布局整份换掉（撤销、重做、恢复默认用）。 */
  const withLayout = (state: WorkspaceState, workspaceId: string, layout: WorkspaceLayout): WorkspaceState => ({
    ...state,
    workspaces: state.workspaces.map((workspace) =>
      workspace.id === workspaceId ? { ...workspace, layout } : workspace,
    ),
  })
  const openBacktest = (workspaceId: string, paneId: PaneId, chartId?: string, layerId?: string): string | null => {
    const layout = layoutOf(workspaceId)
    if (!layout) return null
    const chart = reportChart(layout, paneId, chartId)
    const existing = layout.panes.flatMap((pane) => pane.widgets).find((widget) => widget.kind === 'backtest')
    if (!chart) return focusOrAddWidget('backtest')
    const report = existing ?? { ...newInstance('backtest'), group: chart.group, symbol: chart.symbol }
    const next = dockBacktest(layout, chart, report)
    if (!next) return null
    if (next.tree !== layout.tree || !existing)
      updateLayoutRecorded(workspaceId, (current) => withLayout(current, workspaceId, next))
    else update((current) => withLayout(current, workspaceId, next))
    const layer = layerId ?? chart.config.layers.filter((item) => specFor(chart.kind).strategyLayer?.(item)).at(-1)?.id
    if (layer) requestReport(workspaceId, `${chart.id}:${layer}`)
    return report.id
  }
  const stepLayoutHistory = (workspaceId: string, direction: 'undo' | 'redo'): ActionResult => {
    const layout = layoutOf(workspaceId)
    if (!layout) return fail(t`工作区不存在`)
    const history = layoutHistories.get(workspaceId) ?? EMPTY_LAYOUT_HISTORY
    const stepped = stepLayout(history, direction, layout)
    if (!stepped) return fail(direction === 'undo' ? t`没有可撤销的布局改动` : t`没有可重做的布局改动`)
    update((current) => withLayout(current, workspaceId, stepped.layout), history[direction].at(-1))
    setLayoutHistory(workspaceId, stepped.history)
    return ok()
  }
  /** 工作区没了（删掉、别的窗口删的）：它的布局历史和计数一起丢掉。 */
  const stopLayoutPruning = store.subscribe(() => {
    if (layoutHistories.size === 0) return
    const alive = new Set(store.state.workspace.workspaces.map((workspace) => workspace.id))
    const gone = [...layoutHistories.keys()].filter((id) => !alive.has(id))
    if (gone.length === 0) return
    for (const id of gone) layoutHistories.delete(id)
    store.setState((current) => ({
      ...current,
      layoutHistory: Object.fromEntries(Object.entries(current.layoutHistory).filter(([id]) => alive.has(id))),
    }))
  })
  // 带同步通道的设置（周期、板块、交易日）不进单个面板的撤销：撤销只换回这一个面板，同组别的面板不跟，会分叉。
  // 标了 noHistory 的（帮助面板翻到哪一篇）也不进：它是浏览位置，不是编辑。
  const syncedKeys = (kind: PanelKind) =>
    specFor(kind)
      .fields.filter((field) => field.sync !== undefined || field.noHistory === true)
      .map((field) => field.key)

  /** 把记下的那一部分换回这个面板（画图走 drawings 动作，开着同步时同品种的图一起换，全局同步也告诉别的窗口）。 */
  const restore = (widgetId: string, entry: UndoEntry): ActionResult => {
    const found = findWidget(store.state.workspace, widgetId)
    if (!found) return fail(t`面板不存在`)
    if (entry.type === 'drawings')
      return applyPanelAction(widgetId, { type: 'drawings', symbol: entry.symbol, drawings: entry.drawings })
    update((state) =>
      updateWidget(state, widgetId, (item) => ({
        ...item,
        config:
          entry.type === 'settings'
            ? { ...item.config, settings: restoredSettings(entry, item.config.settings) }
            : { ...item.config, layers: [...entry.layers] },
      })),
    )
    return ok()
  }

  /** 面板动作本体：撤销与重做在这里走历史，其余动作照常执行、改成了就记一笔撤销（#696）。 */
  const recordedPanelAction = (widgetId: string, action: PanelAction, scriptChange?: ScriptChange): ActionResult => {
    if (action.type === 'undo' || action.type === 'redo') {
      const found = findWidget(store.state.workspace, widgetId)
      if (!found) return fail(t`面板不存在`)
      const stepped = step(histories.get(widgetId) ?? EMPTY_HISTORY, action.type, found.widget)
      if (!stepped) return fail(action.type === 'undo' ? t`没有可撤销的` : t`没有可重做的`)
      const result = restore(widgetId, stepped.entry)
      if (result.ok) setHistory(widgetId, stepped.history)
      return result
    }
    const before = findWidget(store.state.workspace, widgetId)?.widget
    const result = applyPanelAction(widgetId, action, scriptChange)
    const recorded = before && result.ok ? entryFor(action, before, syncedKeys(before.kind)) : null
    const after = recorded && findWidget(store.state.workspace, widgetId)?.widget
    if (recorded && after && differs(recorded.entry, after))
      setHistory(widgetId, record(histories.get(widgetId) ?? EMPTY_HISTORY, recorded.entry, recorded.key, Date.now()))
    return result
  }

  /**
   * UI 与 Agent 共用：对一个面板实例做任何修改都只走这里。Agent 经 window.katana 调进来时 by 是它的授权键（#712 的标记靠它）。
   * 「标为已核对」不是面板动作：Agent 的 exec 能交任何 PanelAction，所以它是单独的 verifyAgentWork，只给界面。
   */
  const whiteboardAction = (
    widgetId: string,
    action: Extract<PanelAction, { type: 'whiteboard' }>,
    by: AgentWriter | undefined,
  ): ActionResult => {
    const found = findWidget(store.state.workspace, widgetId)
    if (!found) return fail(t`面板不存在`)
    if (found.widget.kind !== 'whiteboard') return fail(t`只有研究白板能收白板动作`)
    // 模型输出只能是建议：Agent 不能直接改画布，也不能自己接受或拒绝（exec 能交任何面板动作，所以在这里拦）。
    if (by && action.op !== 'propose') return fail(t`Agent 只能提建议（propose），接受、拒绝和改画布只给人`)
    const result = applyWhiteboard(found.widget.board, action, {
      by: by?.agent ?? t`人`,
      at: new Date().toISOString(),
      newId: () => `pr-${crypto.randomUUID().slice(0, 8)}`,
    })
    if (!result.ok) return fail(result.message)
    update((current) => updateWidget(current, widgetId, (item) => ({ ...item, board: result.board })))
    return result.id ? { ok: true, id: result.id } : ok()
  }

  // 会话是这个工作台窗口自己的，不占格子，也不随工作区切换、撤销布局一起换。
  const chat = createStore<{
    widget: PanelInstance | null
    visible: boolean
    position: 'left' | 'right' | { x: number; y: number }
    dragging: boolean
  }>({ widget: null, visible: false, position: 'right', dragging: false })
  const openChat = (dragSide?: 'left' | 'right') => {
    let widget = chat.state.widget ?? newInstance('aliceSession')
    if (widget.config.settings.view === 'history')
      widget = { ...widget, config: { ...widget.config, settings: { ...widget.config.settings, view: '' } } }
    chat.setState((current) => ({
      widget,
      visible: true,
      // 对侧只是从隐藏状态拖开时的落点，已在桌面上的窗口不让位。
      position: !current.visible && dragSide ? dragSide : current.position,
      dragging: dragSide !== undefined,
    }))
    return widget.id
  }
  const hideChat = () => chat.setState((current) => ({ ...current, visible: false, dragging: false }))
  const setChat = (widget: PanelInstance, action: Extract<PanelAction, { type: 'set' }>) => {
    const config = setSetting(specFor('aliceSession'), widget.config, action.key, action.value)
    if (typeof config === 'string') return fail(config)
    chat.setState((current) => ({ ...current, widget: { ...widget, config } }))
    return ok()
  }

  const panelAction = (widgetId: string, action: PanelAction, by?: AgentWriter): ActionResult =>
    !by && action.type === 'set' && chat.state.widget?.id === widgetId
      ? setChat(chat.state.widget, action)
      : // 页签上的灯只认工作台自己的事件源（#2291）：Agent 要提醒人，走它自己的对话与收件箱。
        by && action.type === 'attention'
        ? fail(t`Agent 不能给页签点灯`)
        : by && action.type === 'quickTrade'
          ? fail(t`Agent 不能下单：只能给出建议，由人确认后下`)
          : action.type === 'whiteboard'
            ? asAgent(by, findWidget(store.state.workspace, widgetId)?.workspace.id, () =>
                whiteboardAction(widgetId, action, by),
              )
            : asAgent(by, findWidget(store.state.workspace, widgetId)?.workspace.id, () =>
                recordedPanelAction(widgetId, action),
              )

  const applyPanelAction = (widgetId: string, action: PanelAction, scriptChange?: ScriptChange): ActionResult => {
    const found = findWidget(store.state.workspace, widgetId)
    if (!found) return fail(t`面板不存在`)
    const { widget } = found
    const spec = specFor(widget.kind)
    const withConfig = (result: PanelConfig | string, message?: string): ActionResult => {
      if (typeof result === 'string') return fail(result)
      const available = scriptChange?.available ?? sources()
      if (!isConfig(compactConfig(result, available))) return fail(t`图表存档过大，请先移除不用的图层`)
      if (result !== widget.config) {
        const changed = updateWidget(store.state.workspace, widgetId, (item) => ({ ...item, config: result }))
        if (commit(changed, scriptChange) === false) return fail(t`保存失败，请检查浏览器存储空间`)
      }
      return ok(message)
    }
    switch (action.type) {
      case 'set': {
        const next = setSetting(spec, widget.config, action.key, action.value)
        if (typeof next === 'string') return fail(next)
        if (!isConfig(compactConfig(next, sources()))) return fail(t`图表存档过大，请先移除不用的图层`)
        if (widget.kind === 'accounts' && action.key === 'account') {
          const viewAccount = String(next.settings.account ?? '')
          const latest = freshPrefs()
          if (viewAccount !== latest.viewAccount || viewAccount !== store.state.prefs.viewAccount)
            commitPrefs({ ...latest, viewAccount })
          return ok()
        }
        const channel = spec.fields.find((item) => item.key === action.key)?.sync
        const synced = channel !== undefined && found.workspace.sync[channel]
        // 交易日是整页的：同组里工具换日，图表也跟着换（图上点日子同理），还跨品种发给同页的多股对比成员（#3005：点一只的
        // 日 K 一根，所有分时换到那天）。别的通道只在同类间，周期不跨多股对比：分时要留在 1 分钟。
        const day = channel === 'tradeDate'
        const syncPeers = synced
          ? unionPeers(
              groupPeers(store.state.workspace, widgetId, day),
              day ? comparePeers(store.state.workspace, widgetId) : [],
            )
          : []
        update((current) => {
          let state = updateWidget(current, widgetId, (item) => ({ ...item, config: next }))
          for (const peer of syncPeers) {
            const peerSpec = specFor(peer.kind)
            if (peerSpec.fields.find((item) => item.key === action.key)?.sync !== channel) continue
            const peerNext = setSetting(peerSpec, peer.config, action.key, action.value)
            if (typeof peerNext !== 'string')
              state = updateWidget(state, peer.id, (item) => ({ ...item, config: peerNext }))
          }
          return state
        })
        // 同一联动组在别的窗口里的同类面板也跟着换（要两边的工作区都开了这个通道的同步）。
        if (synced && widget.group !== null)
          broadcast(found.workspace.id, {
            type: 'interval',
            group: widget.group,
            kind: widget.kind,
            key: action.key,
            value: action.value,
          })
        return ok()
      }
      case 'resetTab':
        return withConfig(resetTab(spec, widget.config, action.tab))
      case 'addLayer': {
        const id = `l-${crypto.randomUUID().slice(0, 8)}`
        const result = withConfig(
          addLayer(widget.config, action.ref, id, action.params, action.script, action.scriptId),
        )
        if (!result.ok) return result
        const added = findWidget(store.state.workspace, widgetId)?.widget.config.layers.find((layer) => layer.id === id)
        if (
          added &&
          spec.strategyLayer?.(added) &&
          !openBacktest(found.workspace.id, found.workspace.layout.focusedPaneId, widgetId, id)
        )
          return { ok: true, id, message: t`策略已添加，关掉一个窗格后可打开报告` }
        if (spec.indicatorLayers?.(action.ref)) {
          const prefs = freshPrefs()
          const recents = [action.ref, ...prefs.indicatorRecents.filter((item) => item !== action.ref)].slice(0, 20)
          commitPrefs({ ...prefs, indicatorRecents: recents })
        }
        return { ...result, id }
      }
      case 'layer':
        // 设置栏开着时一格一格调参数算一轮：改之前的那份取设置栏打开时的。
        return withConfig(
          updateLayer(
            widget.config,
            action.id,
            action,
            action.params && store.state.settingsDock?.widgetId === widgetId
              ? store.state.settingsDock.snapshot.layers.find((layer) => layer.id === action.id)
              : undefined,
          ),
        )
      case 'moveLayer':
        return withConfig(moveLayer(widget.config, action.id, action.to))
      case 'sync':
        update((current) => setSyncFlag(current, found.workspace.id, action.flag, action.value))
        return ok()
      case 'replaySession':
        update((current) => setWorkspaceReplay(current, found.workspace.id, action.session))
        return ok()
      case 'settings': {
        const open = store.state.settingsDock
        const objects = settingsObjects(spec, widget.config, (layer) => spec.layerName?.(layer) ?? layer.ref)
        const target = nextSettingsTarget(objects, open?.widgetId === widgetId ? open.target : null, action)
        if (target === null) {
          if (open?.widgetId === widgetId) store.setState((current) => ({ ...current, settingsDock: null }))
        } else if (open?.widgetId !== widgetId)
          store.setState((current) => ({ ...current, settingsDock: { widgetId, target, snapshot: widget.config } }))
        else if (open.target !== target)
          store.setState((current) => ({ ...current, settingsDock: { ...open, target } }))
        return ok()
      }
      case 'settingsRevert': {
        const open = store.state.settingsDock
        if (open?.widgetId !== widgetId) return fail(t`设置栏没开着，没有可撤销的修改`)
        // 不进历史的（填的数量）不是设置，照眼下的留着，不跟着开栏时那份回去。
        const keep = spec.fields.filter((field) => field.noHistory === true).map((field) => field.key)
        const { settings } = widget.config
        return withConfig({
          ...open.snapshot,
          settings: restoredSettings({ type: 'settings', settings: open.snapshot.settings, keep }, settings),
        })
      }
      case 'settingsWidth': {
        if (!Number.isFinite(action.width)) return fail(t`宽度要是数`)
        const width = clampDockWidth(action.width)
        update((current) =>
          updateWidget(current, widgetId, (item) => (item.dockWidth === width ? item : { ...item, dockWidth: width })),
        )
        return ok()
      }
      case 'drawings': {
        const symbol = action.symbol.trim()
        if (!symbolFits(symbol)) return fail(t`品种代码长度 1–32`)
        const had = sharedDrawings(store.state.workspace.workspaces, widgetId, symbol) ?? []
        const next = writeDrawings(store.state.workspace, widgetId, symbol, action.drawings)
        if (!next) return fail(t`绘图太多，存不下了`)
        const trying = store.state.trial
        const elsewhere =
          trying && trying.workspaceId !== found.workspace.id && found.workspace.drawingSync === 'global'
        if (trying?.workspaceId === found.workspace.id) {
          const acted = drawingOps(symbol, had, action.drawings)
          // 开着全局同步时的每一步都记；关掉之后只记删掉「步骤动过的线」，那也是明确删掉。
          trialOps.push(
            ...(found.workspace.drawingSync === 'global'
              ? acted
              : acted.filter((op) => !op.drawing && trialOps.some((old) => old.symbol === symbol && old.id === op.id))),
          )
        }
        if (elsewhere) noteArrived(symbol, action.drawings)
        update(() => next)
        if (elsewhere) receiveIntoTrialBase(symbol, action.drawings)
        if (found.workspace.drawingSync === 'global')
          broadcast(found.workspace.id, { type: 'drawings', symbol, drawings: action.drawings })
        return ok()
      }
      case 'whiteboard':
        return fail(t`白板动作走 panelAction 的入口`)
      case 'undo':
      case 'redo':
        return panelAction(widgetId, action)
      case 'drawingSync': {
        if (!(['off', 'layout', 'global'] as const).includes(action.mode))
          return fail(t`同步方式只有 off、layout、global`)
        const next = setDrawingSync(store.state.workspace, found.workspace.id, action.mode)
        if (!next) return fail(t`合起来的绘图太多，存不下了`)
        update(() => next)
        if (action.mode === 'global' && found.workspace.drawingSync !== 'global')
          joinedInTrial(found.workspace.id, found.workspace)
        // 开全局同步合出来的那一份也告诉别的窗口：它们拥有的全局工作区换成同一份
        // （范围里的图合完都是同一份，读发起的这张图就行）
        if (action.mode === 'global' && found.workspace.drawingSync !== 'global')
          for (const [symbol, drawings] of Object.entries(findWidget(next, widgetId)?.widget.drawings ?? {}))
            broadcast(found.workspace.id, { type: 'drawings', symbol, drawings })
        return ok()
      }
      case 'indicatorTemplate': {
        const isIndicator = spec.indicatorLayers
        if (!isIndicator) return fail(t`这种面板没有指标`)
        const prefs = freshPrefs()
        if (action.op === 'save') {
          const next = saveIndicatorTemplate(
            prefs.indicatorTemplates,
            action.name,
            templateLayers(widget.config.layers, isIndicator),
          )
          if (typeof next === 'string') return fail(next)
          commitPrefs({ ...prefs, indicatorTemplates: next })
          const saved = action.name.trim()
          return ok(t`已存指标模板「${saved}」`)
        }
        const template = prefs.indicatorTemplates.find((item) => item.name === action.name)
        if (!template) {
          const { name } = action
          return fail(t`没有指标模板「${name}」`)
        }
        if (action.op === 'delete') {
          commitPrefs({ ...prefs, indicatorTemplates: prefs.indicatorTemplates.filter((item) => item !== template) })
          return ok()
        }
        const templateName = template.name
        return withConfig(
          applyIndicatorTemplate(widget.config, template, isIndicator, () => `l-${crypto.randomUUID().slice(0, 8)}`),
          t`已套用指标模板「${templateName}」`,
        )
      }
      case 'clearLayers':
        return withConfig(widget.config.layers.length ? { ...widget.config, layers: [] } : widget.config)
      case 'column':
        return withConfig(updateColumn(spec.columns, widget.config, action.id, action))
      case 'moveColumn':
        return withConfig(moveColumn(spec.columns, widget.config, action.id, action.to))
      case 'tool':
        return withConfig(setToolHidden(spec.tools, widget.config, action.id, action.hidden))
      case 'moveTool':
        return withConfig(moveTool(spec.tools, widget.config, action.id, action.to))
      case 'showAllTools':
        return withConfig({ ...widget.config, toolbar: { ...widget.config.toolbar, hidden: [] } })
      case 'rename': {
        const title = action.title.trim()
        if (title.length > 64) return fail(t`名称最多 64 字`)
        update((current) =>
          updateWidget(current, widgetId, (item) => {
            const next = { ...item }
            if (title) next.title = title
            else delete next.title
            return next
          }),
        )
        return ok()
      }
      case 'symbol': {
        const symbol = action.symbol?.trim() ?? null
        if (symbol !== null && !symbolFits(symbol)) return fail(t`品种代码长度 1–32`)
        const unknown = symbol === null ? null : unknownSymbol(symbol, openSourceIds(store.state.prefs.connections))
        if (unknown) return fail(unknown)
        if (widget.group === 'A') opening.cancel(found.workspace.id)
        // 这张图等着的「看图」是旧品种的：换了品种就作废
        dropLook(widgetId)
        update((current) => setWidgetSymbol(current, widgetId, symbol))
        if (symbol !== null) {
          const prefs = freshPrefs()
          commitPrefs({ ...prefs, recentSymbols: recordSymbolChange(prefs.recentSymbols, symbol) })
        }
        // 同一联动组在别的窗口里的面板也跟着换品种。
        if (widget.group !== null) broadcast(found.workspace.id, { type: 'symbol', group: widget.group, symbol })
        return ok()
      }
      case 'group':
        update((current) => setWidgetGroup(current, widgetId, action.group))
        return ok()
      case 'showRange': {
        if (!Number.isFinite(action.from) || !Number.isFinite(action.to) || action.from > action.to)
          return fail(t`起止时间要是数，起不晚于止`)
        if (!symbolFits(action.symbol)) return fail(t`品种代码长度 1–32`)
        if (widget.group === null && widget.kind !== 'chart')
          return fail(t`先联动：给这个面板和图表选同一个联动组（左上角的圆点）`)
        const message = {
          type: 'show',
          symbol: action.symbol,
          from: action.from,
          to: action.to,
          ...(action.trip ? { trip: action.trip } : {}),
        } as const
        // 图表自己和同组的图（跨类：日志点一笔，同组的图收）；别的窗口里同组的图经通道收。
        const charts = found.workspace.layout.panes
          .flatMap((pane) => pane.widgets)
          .filter(
            (item) =>
              item.kind === 'chart' && (item.id === widgetId || (widget.group !== null && item.group === widget.group)),
          )
        link.deliver(
          charts.map((item) => item.id),
          message,
        )
        if (widget.group !== null)
          bridge.send({ type: 'link', group: widget.group, kind: 'chart', flag: null, message })
        return ok()
      }
      case 'drawingTool': {
        if (!spec.drawingTools) return fail(t`这个面板没有绘图工具`)
        if (action.tool !== null && !spec.drawingTools(action.tool)) {
          const { tool } = action
          return fail(t`没有绘图工具 ${tool}`)
        }
        // 拿着的工具是视图状态：不进存档，只递给这一个面板（不发给同组，也不过窗口）。
        link.deliver([widgetId], { type: 'drawingTool', tool: action.tool })
        return ok()
      }
      case 'quickTrade': {
        if (widget.kind !== 'chart') return fail(t`只有图表有快捷买卖`)
        // 是一次交易，不是面板的状态：不进存档、不进撤销，只递给这一个面板（它按确认门槛下单）。
        link.deliver([widgetId], { type: 'quickTrade', side: action.side })
        return ok()
      }
      case 'attention': {
        // 看不见的页签才记（tab-attention.ts）；是视图状态，不进存档。
        const next = markTab(store.state.attention, store.state.workspace, widgetId, action.topic, action.on)
        if (next !== store.state.attention) store.setState((current) => ({ ...current, attention: next }))
        return ok()
      }
      case 'template': {
        const book = store.state.templates[widget.kind] ?? emptyBook()
        const outcome = applyTemplateAction(spec, book, widget.config, action)
        if (typeof outcome === 'string') return fail(outcome)
        if (outcome.book !== book) commitTemplates({ ...store.state.templates, [widget.kind]: outcome.book })
        const renamedFrom = action.op === 'rename' ? action.name?.trim() : undefined
        const removed = action.op === 'delete' ? action.name?.trim() : undefined
        update((current) => {
          let next = updateWidget(current, widgetId, (item) => {
            const saved = item.config.settings.groupingBySymbol
            if (item.kind !== 'orderBook' || action.op !== 'load' || !saved) return { ...item, config: outcome.config }
            const settings = { ...outcome.config.settings, groupingBySymbol: saved }
            return { ...item, config: { ...outcome.config, settings } }
          })
          // 同类其他面板引用了被改名或删除的模板时，同步引用。
          if (renamedFrom)
            next = updateWidgetsOfKind(next, widget.kind, (item) =>
              item.config.template === renamedFrom
                ? { ...item, config: { ...item.config, template: action.newName!.trim() } }
                : item,
            )
          if (removed)
            next = updateWidgetsOfKind(next, widget.kind, (item) =>
              item.config.template === removed ? { ...item, config: { ...item.config, template: null } } : item,
            )
          return next
        })
        return ok(outcome.message)
      }
      default:
      // Agent 交来的动作只在运行时才知道是什么（例：它以为有「标为已核对」）：不认的类型照实拒绝。
      {
        const unknownType = String((action as { type?: unknown }).type)
        return fail(t`没有面板动作 ${unknownType}`)
      }
    }
  }

  /**
   * 联动组内的短暂通道（十字线、可见时间范围、价格范围）：同一工作区、同一联动组、同类面板，且这个工作区开了对应的同步开关才投递
   * （价格范围不归工作区开关管，开关是每张图的「链接价格轴」，由面板两头各自查）。
   * 每次发都现查工作区，开关或联动组刚改过就按新的来。
   */
  const link = createLinkBus(
    (from, flag, across) => {
      const state = store.state.workspace
      const found = findWidget(state, from)
      if (!found || (flag !== null && !found.workspace.sync[flag])) return []
      // 十字线的时刻（发给同组所有类的面板）、可见时间范围还跨品种发给同页的多股对比成员（#3005，compare-peers.ts）：
      // 品种不同只画竖线、范围按时刻对。
      if (!across)
        return unionPeers(groupPeers(state, from), flag === 'time' ? comparePeers(state, from) : []).map(
          (peer) => peer.id,
        )
      const group = found.widget.group
      const same =
        group === null
          ? []
          : found.workspace.layout.panes
              .flatMap((pane) => pane.widgets)
              .filter((item) => item.id !== from && item.group === group)
      return unionPeers(same, flag === 'crosshair' ? comparePeers(state, from) : []).map((item) => item.id)
    },
    // 同一联动组字母在别的窗口里的同类面板也收到（同样要工作区开了对应的开关；价格范围不归工作区开关管）。
    (from, message) => {
      if (message.type === 'priceRangeEnd') {
        bridge.send({ type: 'link', group: message.group, kind: 'chart', flag: null, message })
        return
      }
      const found = findWidget(store.state.workspace, from)
      if (!found || found.widget.group === null) return
      const flag = LINK_FLAG[message.type]
      if (flag !== null && !found.workspace.sync[flag]) return
      bridge.send({ type: 'link', group: found.widget.group, kind: found.widget.kind, flag, message })
    },
  )

  /**
   * 别处来了一份某品种的全部画图：跟上一份比出增、改、删记下。试穿前没开全局同步、试穿里也还没开的不相干，
   * 只更新上一份。
   */
  function noteArrived(symbol: string, drawings: readonly Drawing[]) {
    const trial = store.state.trial
    const base = trialBase
    if (!trial || !base) return
    const own = store.state.workspace.workspaces.find((item) => item.id === trial.workspaceId)
    if (base.drawingSync === 'global' || own?.drawingSync === 'global')
      trialArrived.push(...drawingOps(symbol, trialSeen.get(symbol) ?? [], drawings))
    trialSeen.set(symbol, drawings)
  }

  /** 试穿中的工作区不收别处的画图，但存档里它的正式布局照常收。 */
  function receiveIntoTrialBase(symbol: string, drawings: readonly Drawing[]) {
    const base = trialBase
    if (!store.state.trial || !base) return
    const only = { ...store.state.workspace, workspaces: [base] }
    const received = receiveGlobalDrawings(only, owned(), symbol, drawings)?.workspaces[0]
    if (!received || received === base) return
    const before = archived(store.state.workspace)
    trialBase = received
    if (store.state.archiveStatus !== 'invalid') persist(before, archived(store.state.workspace))
  }

  /** 别的窗口里联动组发生的事：落到本窗口拥有的工作区里同组的面板上。收到的不再往外发，所以窗口之间不回声。 */
  const receiveBridge = (message: BridgeMessage) => {
    if (message.type === 'drawings') {
      noteArrived(message.symbol, message.drawings)
      update((current) => receiveGlobalDrawings(current, owned(), message.symbol, message.drawings) ?? current)
      receiveIntoTrialBase(message.symbol, message.drawings)
      return
    }
    const mine = store.state.workspace.workspaces.filter((workspace) => owned().has(workspace.id))
    /**
     * 别的窗口里 Agent 换的品种、周期（#1266）：跟着换的面板算 Agent 改的，本窗口拥有的每个工作区都照 markAgentWrites 比一遍
     * （已经带标记的、这次跟着变了的重新打上未核对；人做的面板只是换了品种，不打）。人换的（没带 origin）原样。
     */
    const markReceived = (before: WorkspaceState, after: WorkspaceState, origin: AgentOrigin | undefined) =>
      origin ? mine.reduce((state, workspace) => markAgentWrites(before, state, workspace.id, origin), after) : after
    if (message.type === 'symbol') {
      if (message.symbol !== null && unknownSymbol(message.symbol, openSourceIds(store.state.prefs.connections))) return
      // 别的窗口选过或清空过：这边还在等的自动选品作废
      if (message.group === 'A') for (const workspace of mine) opening.cancel(workspace.id)
      update((current) =>
        markReceived(
          current,
          setGroupSymbol(
            current,
            mine.map((workspace) => workspace.id),
            message.group,
            message.symbol,
          ),
          message.origin,
        ),
      )
      return
    }
    if (message.type === 'link') {
      const ids = mine
        .filter((workspace) => message.flag === null || workspace.sync[message.flag])
        .flatMap((workspace) => workspace.layout.panes.flatMap((pane) => pane.widgets))
        .filter(
          (widget) =>
            widget.group === message.group &&
            (widget.kind === message.kind ||
              message.message.type === 'priceRange' ||
              message.message.type === 'priceRangeEnd' ||
              message.message.type === 'priceRangeAsk'),
        )
        .map((widget) => widget.id)
      link.deliver(ids, message.message)
      return
    }
    const spec = specFor(message.kind)
    const channel = spec.fields.find((field) => field.key === message.key)?.sync
    if (channel === undefined) return
    const targets = mine
      .filter((workspace) => workspace.sync[channel])
      .flatMap((workspace) => workspace.layout.panes.flatMap((pane) => pane.widgets))
      .filter((widget) => widget.group === message.group && (channel === 'tradeDate' || widget.kind === message.kind))
    update((current) => {
      let state = current
      for (const target of targets) {
        const targetSpec = specFor(target.kind)
        if (targetSpec.fields.find((field) => field.key === message.key)?.sync !== channel) continue
        const config = setSetting(targetSpec, target.config, message.key, message.value)
        if (typeof config !== 'string') state = updateWidget(state, target.id, (item) => ({ ...item, config }))
      }
      return markReceived(current, state, message.origin)
    })
  }
  const stopBridge = bridge.subscribe(receiveBridge)

  /**
   * 别的窗口写了存档（storage 事件只给别的窗口，自己写的不会收到）：别的工作区照收，本窗口拥有的以本地为准（决策记录 0028）。
   * 合并出来的和收到的不一样，说明收到的那份里本窗口拥有的工作区不是我们的样子（两边几乎同时写、读到的不是最新）：
   * 把合并结果写回去，让两边最终一致。
   */
  const receiveArchive = (raw: string | null): boolean => {
    if (!raw || store.state.archiveStatus === 'invalid') return false
    const received = decodeWorkspaceState(raw, sources())
    if (!received) return false
    archiveRaw = raw
    const held = owned()
    opening.retain(held)
    const local = store.state.workspace
    const workspace = alignAccounts(mergeSaved(local, received, held), store.state.prefs.viewAccount)
    store.setState((current) => ({ ...current, workspace, archiveStatus: 'saved' }))
    // 没有 Web Locks 时两个窗口可能同时「拥有」同一个工作区、各写各的，写回去只会来回改写：这时不写回。
    if (locks.supported && heldDiffers(local, received, held)) {
      try {
        const library = readLibrary(storage, PREFS_STORAGE_KEY)
        const settled = localArchive(
          {
            ...archived(workspace),
            activeWorkspaceId: received.activeWorkspaceId,
          },
          library.sources,
          library.commitId,
        )
        storage.setItem(WORKSPACE_STORAGE_KEY, settled)
        archiveRaw = settled
      } catch {
        /* 写不进去就等下一次修改 */
      }
    }
    return true
  }

  /**
   * 这个窗口要看某个工作区：先拿它的锁，拿到了再放掉之前持有的（切换时释放），并把它设为当前；别的窗口占着就返回 false，
   * 什么都不改（之前持有的也不放，窗口还能回去）。连着快速切换时只认最后一次。
   */
  let latestClaim = ''
  const claimWorkspace = async (id: string): Promise<boolean> => {
    if (!hasWorkspace(id)) return false
    latestClaim = id
    const had = locks.held().has(id)
    const granted = await locks.claim(id)
    if (!granted) return false
    if (latestClaim !== id || !hasWorkspace(id)) {
      if (!had) locks.release(id)
      return false
    }
    for (const other of locks.held()) if (other !== id) locks.release(other)
    update((current) => selectWorkspace(current, id))
    return true
  }

  /** 不能恢复默认布局的原因（#2278）：来源不知道，或来源的模板已经没了；能恢复是 null。 */
  const resetBlocker = (workspace: ConsoleWorkspace): string | null => {
    const origin = workspace.origin
    if (!origin) return t`这个工作区是空白新建的或来自旧存档，不知道它的默认布局`
    if (origin.kind === 'template' && !WORKSPACE_TEMPLATES.some((item) => item.id === origin.template))
      return t`这个工作区的模板已经没有了`
    if (origin.kind === 'myTemplate') {
      const mine = myTemplateById(origin.template)
      if (!mine) return t`建这个工作区的那份「我的模板」已经删掉了`
      if (!myTemplateWorkspace(mine)) return t`建这个工作区的那份「我的模板」读不出来了`
    }
    return null
  }
  /** 个人偏好里的一份我的模板（#2279），按它的 id 找；没有是 undefined。 */
  const myTemplateById = (id: string) => store.state.prefs.workspaceTemplates?.find((item) => item.id === id)

  /**
   * 按模板新建（#782）：内置模板照规格搭，并记下来源给「恢复默认布局」（#2278）；
   * 我的模板（#2279）走导入那条路。新标签的默认首屏（#2236 的 DEFAULT_TEMPLATE）也走这里。
   */
  const createFromTemplate = (id: string, templateId: string, initialSymbol?: string): string | null => {
    const template = WORKSPACE_TEMPLATES.find((item) => item.id === templateId)
    if (!template) {
      const mine = myTemplateById(templateId)
      const source = mine ? myTemplateWorkspace(mine) : null
      if (!mine || !source) return null
      // 来源记成这份我的模板：「恢复默认布局」回到存模板时的样子（#2279）。
      const imported = importWorkspace(store.state.workspace, id, {
        ...source,
        origin: { kind: 'myTemplate', template: mine.id },
      })
      const named = imported === store.state.workspace ? imported : renameWorkspace(imported, id, mine.name)
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 只写进日志的动词，日志不翻
      return logCreated(created(named, id), '从模板新建')
    }
    const source = activeWorkspace(store.state.workspace)
    const { panes, focusedPaneId } = source.layout
    const focus = panes.find((pane) => pane.id === focusedPaneId)
    const from = focus?.widgets[focus.activeWidgetIndex]
    const current =
      (from && currentSymbol(source, from)) ??
      panes.flatMap((pane) => pane.widgets).find((item) => item.kind === 'chart' && item.symbol)?.symbol
    // 正在看的直接带过去：换成最近手选的另一个，下单面板会对着别的品种
    const carried = ['trading-desk', 'trading-desk-wide', 'quant-research', 'strategy-run'].includes(templateId)
      ? current
      : undefined
    const symbol = initialSymbol ?? carried
    if (created(addWorkspace(store.state.workspace, id), id) === null) return null
    buildWorkspace(
      id,
      template.spec(),
      (change) =>
        update((current) => {
          const next = change(current)
          return symbol ? setGroupSymbol(next, [id], 'A', symbol) : next
        }),
      templateId,
    )
    // 记下来源：「恢复默认布局」回到这份模板（#2278）。
    update((current) => ({
      ...current,
      workspaces: current.workspaces.map((workspace) =>
        workspace.id === id ? { ...workspace, origin: { kind: 'template', template: templateId } } : workspace,
      ),
    }))
    if (!symbol && (template.group === 'crypto' || (template.group === 'general' && source.market !== 'cn')))
      opening.start(activeWorkspace(store.state.workspace), current)
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 只写进日志的动词，日志不翻
    return logCreated(id, '从模板新建')
  }

  /**
   * 按工作区规格把整个工作区换掉（setWorkspaceLayout 的本体）。apply 是怎么写进去：Agent 整份换布局记一步布局历史（#2283 审查），
   * 从模板新建的是刚建的工作区，不记。
   */
  const buildWorkspace = (
    workspaceId: string,
    spec: WorkspaceSpec,
    apply: (change: (current: WorkspaceState) => WorkspaceState) => boolean = update,
    templateId?: string,
  ): { ok: true; ids: string[] } => {
    const layout = buildLayout(spec, (kind, settings) =>
      deskPanel(settings ? (newInstanceWith(kind, settings) ?? newInstance(kind)) : newInstance(kind), templateId),
    )
    apply((current) => ({
      ...current,
      workspaces: current.workspaces.map((workspace) => {
        if (workspace.id !== workspaceId) return workspace
        // 规格给了名字就是有人写下了名字：去掉自动名标记，不然界面上显示的还是标记翻出来的「工作区 N」（同 renameWorkspace）。
        const { autoName: _auto, ...named } = workspace
        return {
          ...(spec.name ? { ...named, name: spec.name.trim() } : workspace),
          layout,
          sync: { ...workspace.sync, ...spec.sync },
        }
      }),
    }))
    const ids = layout.panes.flatMap((pane) => pane.widgets.map((widget) => widget.id))
    // 开着设置栏的那个面板没了，设置栏跟着关。
    const dock = store.state.settingsDock
    if (dock && findWidget(store.state.workspace, dock.widgetId) === null)
      store.setState((current) => ({ ...current, settingsDock: null }))
    log.info('workspace', `按规格搭好工作区：${workspaceName(workspaceId)}，${layout.panes.length} 格`)
    return { ok: true, ids }
  }

  /**
   * 请这个窗口切到某个工作区（命令搜索与 Agent 的 switchWorkspace 用）：工作区由路由打开，控制器自己不改路由，
   * 先拿到工作区的锁（决策记录 0028），再把请求交给正在显示工作区的界面（onWorkspaceRequest），界面照 Ctrl+数字 那样导航过去，
   * 路由再拿锁时是本窗口已经持有、一定成。先拿锁是因为 elsewhere() 是上次刷新时的样子，别的窗口可能刚把它打开（PR #2298 审查）。
   * 工作区不存在、在另一个窗口里开着（拿不到锁）、或这个窗口没有界面在听时不切，返回原因。
   */
  const requestWorkspace = async (id: string): Promise<ActionResult> => {
    if (!hasWorkspace(id)) return fail(t`工作区不存在`)
    if (locks.elsewhere().has(id)) return fail(t`这个工作区在另一个窗口里开着`)
    if (workspaceRequests.size === 0) return fail(t`这个窗口没有在显示工作区`)
    const had = locks.held().has(id)
    if (!(await locks.claim(id))) return fail(t`这个工作区在另一个窗口里开着`)
    // 等锁的时候工作区被删了、或界面卸掉了：放掉刚拿的锁，不切。
    if (!hasWorkspace(id) || workspaceRequests.size === 0) {
      if (!had) locks.release(id)
      return fail(hasWorkspace(id) ? t`这个窗口没有在显示工作区` : t`工作区不存在`)
    }
    await Promise.allSettled([...workspaceRequests].map((listener) => listener(id)))
    // 界面没真切过去（导航被后来的切换顶掉、后来那个又拿不到锁）：放掉刚拿的锁，不然这个窗口白占着它，别的窗口也打不开（PR #2298 审查）。
    // 切过去了的话路由拿锁时本窗口已经持有，锁留着；切到别处成功的那次会把它连同别的一起放掉（claimWorkspace）。
    // 没切过去就照实回没切成，命令搜索与 Agent 不能把它当成功。
    if (store.state.workspace.activeWorkspaceId !== id) {
      if (!had) locks.release(id)
      return fail(t`没切过去：被后来的切换顶掉了`)
    }
    return ok()
  }

  /**
   * 多股对比（复盘吧 Z97，#3005）：新开一个工作区，每只股票一格日 K + 分时（compare/compare-layout.ts 排版），切过去。
   * 每张图都是多股对比的成员（compareLink）：同页跨品种同步十字线时刻、可见时间范围与交易日；前四只的那一对进联动组 A–D（换品种两张一起换），
   * 联动组只有四个字母（KatanaUI 的 LinkGroup），第五只起不进组。工作区开十字线、时间、交易日同步，关周期同步（分时要留在 1 分钟，周期由多股对比条一处切全页日 K）。
   * 搭出来是普通工作区：可拖、可存成我的模板。代码去重、超过 10 只只取前 10 只（message 里说）；工作区开满了失败。
   */
  const openCompare = (input: readonly string[]): ActionResult => {
    const { symbols, dropped } = compareSymbols(input)
    if (symbols.length === 0) return fail(t`没有要对比的品种`)
    // 写入前按存档的上限挡：超长的品种存得下、读不回来，整份工作区就打不开了。
    const long = symbols.find((symbol) => !symbolFits(symbol))
    if (long !== undefined) return fail(t`品种代码超过 ${MAX_SYMBOL_LENGTH} 字，没有开新页：${long}`)
    let broken = false
    const pairs = symbols.map(() => `p${crypto.randomUUID().slice(0, 8)}`)
    const make = (role: CompareRole, symbol: string, index: number): PanelInstance => {
      // 两张都不画新闻标记：十只同屏时每张日 K 都挂一条「没有新闻数据源…」之类的状态牌，八格里出现四次（评审 #3006）；
      // 分时格子窄，一分钟线上的标记挤成一排。要看新闻在那一张图的设置里打开。
      const settings: Settings =
        role === 'daily'
          ? // 图型与分时相关的几项显式写上：用户把分时存成了图表的默认模板时，新图从模板起，不写就成了分时（评审 #3006）。
            {
              barType: 'time',
              timeframe: 'D',
              chartType: 'candles',
              baselineAtPrevClose: false,
              intradayDays: '1',
              newsMarks: false,
              [COMPARE_LINK]: true,
              [COMPARE_PAIR]: pairs[index],
            }
          : { ...INTRADAY_SETTINGS, newsMarks: false, [COMPARE_LINK]: true, [COMPARE_PAIR]: pairs[index] }
      const built = newInstanceWith('chart', settings)
      // 预设里有一项装不上：整页不开，不拿默认图顶上（默认图不是成员，同步和图型都没有）。
      broken ||= built === null
      let instance = built ?? newInstance('chart')
      if (role === 'intraday' && !instance.config.layers.some((layer) => layer.ref === INTRADAY_AVERAGE)) {
        const config = addLayer(instance.config, INTRADAY_AVERAGE, `l-${crypto.randomUUID().slice(0, 8)}`, {
          ...INTRADAY_AVERAGE_PARAMS,
        })
        if (typeof config === 'string') broken = true
        else instance = { ...instance, config }
      }
      return { ...instance, symbol, group: LINK_GROUPS[index] ?? null }
    }
    const layout = buildCompareLayout(symbols, make)
    if (broken) return fail(t`多股对比的图表预设装不上，没有开新页`)
    const id = `ws-${crypto.randomUUID()}`
    if (created(addWorkspace(store.state.workspace, id), id) === null) return fail(t`工作区开满了：先关掉一个`)
    const name = t`多股对比 · ${symbols.length} 只`
    update((current) => ({
      ...current,
      workspaces: current.workspaces.map((workspace) => {
        if (workspace.id !== id) return workspace
        const { autoName: _auto, ...named } = workspace
        return {
          ...named,
          name,
          layout,
          sync: { ...workspace.sync, crosshair: true, time: true, tradeDate: true, interval: false },
        }
      }),
    }))
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 只写进日志的动词，日志不翻
    logCreated(id, '多股对比新建')
    void requestWorkspace(id)
    return { ok: true, id, ...(dropped > 0 ? { message: t`最多对比 10 只，多的 ${dropped} 只没放进去` } : {}) }
  }

  if (read.status === 'fresh') opening.start(activeWorkspace(store.state.workspace))

  return {
    store,
    ticketPrices: { subscribe: ticketPrices.subscribe },
    hasWorkspace,
    panelAction,
    openBacktest,
    link,
    /** 个股预览的浮层状态（#2985）：本窗口一个，面板经 PanelHost 请求打开，外壳挂浮层。 */
    stockPreview: createStockPreview(),
    receiveArchive,
    claimWorkspace,
    /** 窗口持有的工作区锁（同一工作区只在一个窗口打开，决策记录 0028）：界面读「别的窗口占着哪些」用它。 */
    locks,
    /**
     * 没指定工作区时（直接打开应用）该看哪个：最近用过而且没被别的窗口占着的；全被占着就新建一个；放不下新的（满了）返回 null。
     */
    freeWorkspaceId: async (): Promise<string | null> => {
      await locks.refresh()
      const taken = locks.elsewhere()
      const state = store.state.workspace
      const free = recentWorkspaces(state).find((workspace) => !taken.has(workspace.id))
      if (free) return free.id
      const id = `ws-${crypto.randomUUID()}`
      return created(addWorkspace(state, id), id)
    },
    dispose: () => {
      opening.dispose()
      for (const stop of addedPriceStops) stop()
      stopPruning.unsubscribe()
      stopTicketPruning.unsubscribe()
      stopLayoutPruning.unsubscribe()
      stopBridge()
      bridge.dispose()
      locks.dispose()
      stopMarkPruning.unsubscribe()
    },
    receiveTemplates: () => store.setState((current) => ({ ...current, templates: loadTemplates(storage) })),
    /** 别的标签页改了个人偏好（自选列表、指标收藏、连接）：换成存储里的那份，免得这边下次写入把它盖掉。 */
    receivePrefs: () => {
      const prefs = loadPrefs(storage, store.state.prefs.connections)
      prefs.viewAccount ??= legacyAccount
      applyPrefs(prefs)
    },
    activeWorkspace: () => activeWorkspace(store.state.workspace),
    activateWorkspace: (id: string) => hasWorkspace(id) && (update((current) => selectWorkspace(current, id)) || true),
    createWorkspace: (id: string) => {
      // 市场范围有默认首屏（A 股是全市场看板）就用它；没有的市场是空白新标签。
      const templateId = DEFAULT_TEMPLATE[activeWorkspace(store.state.workspace).market]
      const fromTemplate = templateId === undefined ? null : createFromTemplate(id, templateId)
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 只写进日志的动词，日志不翻
      return fromTemplate ?? logCreated(created(addWorkspace(store.state.workspace, id), id), '新建')
    },
    /**
     * 从模板新建一个工作区（决策记录 0001，#782）：先照常新建一个，再按模板的规格搭好分格、面板与联动组，名字用模板的。
     * 没有这份模板、或者工作区开满了，返回 null。搭出来的就是普通工作区，之后随便改。
     * 我的模板（#2279）走导入那条路：存下的工作区原样搭出来、面板换新 id，名字用模板的。
     */
    createWorkspaceFromTemplate: (id: string, templateId: string, initialSymbol?: string): string | null => {
      const made = createFromTemplate(id, templateId, initialSymbol)
      // 模板库的「最近用过」（#2723）：只记人从菜单或模板库选的；新标签的默认首屏也走 createFromTemplate，不算。
      if (made) {
        const prefs = freshPrefs()
        commitPrefs({
          ...prefs,
          templateRecents: recordTemplateUse(prefs.templateRecents ?? {}, templateId, Date.now()),
        })
      }
      return made
    },
    /** 模板库里收藏 / 取消收藏一份模板（#2723），存进个人偏好（跟我的模板同一份）。 */
    toggleTemplateFavorite: (templateId: string) => {
      const prefs = freshPrefs()
      commitPrefs({ ...prefs, templateFavorites: toggleTemplateFavorite(prefs.templateFavorites ?? [], templateId) })
    },
    /** 把工作区存成我的模板（#2279，工作区标签右键「存为模板…」）：存进个人偏好，「从模板新建」的「我的模板」里列出来。 */
    saveWorkspaceTemplate: (workspaceId: string, name: string): ActionResult => {
      const workspace = store.state.workspace.workspaces.find((item) => item.id === workspaceId)
      if (!workspace) return fail(t`没有这个工作区`)
      const prefs = freshPrefs()
      const result = applyMyTemplateAction(
        prefs.workspaceTemplates ?? [],
        { type: 'save', name, workspace },
        () => `my-${crypto.randomUUID().slice(0, 8)}`,
      )
      if (!result.ok) return fail(result.message)
      commitPrefs({ ...prefs, workspaceTemplates: result.list })
      log.info('workspace', `存为模板：${workspaceName(workspaceId)} → ${name.trim()}`)
      return result.id ? { ok: true, id: result.id } : ok()
    },
    removeWorkspaceTemplate: (templateId: string) => {
      const prefs = freshPrefs()
      const result = applyMyTemplateAction(prefs.workspaceTemplates ?? [], { type: 'remove', id: templateId }, () => '')
      if (!result.ok) return
      // 删掉的模板也从模板库的收藏与最近用过里去掉（#2723）。
      const memory = forgetTemplate(
        { favorites: prefs.templateFavorites ?? [], recents: prefs.templateRecents ?? {} },
        templateId,
      )
      commitPrefs({
        ...prefs,
        workspaceTemplates: result.list,
        templateFavorites: memory.favorites,
        templateRecents: memory.recents,
      })
    },
    cloneWorkspaceTab: (id: string, sourceId: string) =>
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 只写进日志的动词，日志不翻
      logCreated(created(duplicateWorkspace(store.state.workspace, id, sourceId), id), '克隆'),
    importWorkspaceTab: (id: string, source: ConsoleWorkspace) => {
      if (source.layout.panes.some((pane) => pane.widgets.some((widget) => !isConfig(widget.config)))) return null
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 只写进日志的动词，日志不翻
      return logCreated(created(importWorkspace(store.state.workspace, id, source), id), '导入')
    },
    removeWorkspace: (id: string): string | null => {
      // 别的窗口正开着它：删了那个窗口里的就没了，先在那个窗口里关。
      if (locks.elsewhere().has(id)) {
        log.warn('workspace', `没删工作区：${workspaceName(id)} 正在另一个窗口里打开，先在那个窗口里关掉它`)
        return null
      }
      const next = closeWorkspace(store.state.workspace, id)
      if (next === store.state.workspace) return null
      opening.cancel(id)
      const name = workspaceName(id)
      commit(next)
      locks.release(id)
      log.info('workspace', `删除工作区：${name}`)
      return next.activeWorkspaceId
    },
    /** 撤销删除工作区（#724）：原样放回第 index 位；放不回（同 id 已在、满了）返回 false。 */
    restoreWorkspace: (workspace: ConsoleWorkspace, index: number): boolean => {
      const restored = update((current) => restoreWorkspace(current, workspace, index))
      if (restored) log.info('workspace', `恢复工作区：${displayName(workspace)}`)
      return restored
    },
    renameWorkspaceTab: (id: string, name: string) => update((current) => renameWorkspace(current, id, name)),
    toggleWorkspaceFavorite: (id: string) => update((current) => toggleWorkspaceFavorite(current, id)),
    setTradeBar: (id: string, flags: readonly string[]) => {
      if (!store.state.workspace.workspaces.some((w) => w.id === id)) return
      const prefs = freshPrefs()
      const tradeBars = { ...prefs.tradeBars }
      if (flags.length) tradeBars[id] = [...new Set(flags)]
      else delete tradeBars[id]
      commitPrefs({ ...prefs, tradeBars })
    },
    setMarket: (id: string, market: MarketScope) => update((current) => setWorkspaceMarket(current, id, market)),
    reorderWorkspaceTabs: (sourceId: string, targetId: string) =>
      update((current) => reorderWorkspaces(current, sourceId, targetId)),
    setSync: (workspaceId: string, flag: keyof SyncFlags, value: boolean) =>
      update((current) => setSyncFlag(current, workspaceId, flag, value)),
    /** 命令搜索选了一项（#697）：记进跨工作区的「最近」，最新的在前。 */
    rememberQuickSearch: (id: string) => {
      const prefs = freshPrefs()
      const recents = [id, ...prefs.quickSearchRecents.filter((item) => item !== id)].slice(0, MAX_QUICK_SEARCH_RECENTS)
      commitPrefs({ ...prefs, quickSearchRecents: recents })
    },
    toggleIndicatorFavorite: (ref: string) => {
      const prefs = freshPrefs()
      const favorites = prefs.indicatorFavorites
      commitPrefs({
        ...prefs,
        indicatorFavorites: favorites.includes(ref) ? favorites.filter((item) => item !== ref) : [...favorites, ref],
      })
    },
    saveReplayTemplate: (template: ReplayTemplate): ActionResult => {
      const prefs = freshPrefs()
      const next = upsertReplayTemplate(prefs.replayTemplates, template)
      if (!next) {
        const limit = prefs.replayTemplates.length
        return fail(t`回放模板满了（最多 ${plural(limit, { other: '# 个' })}），先删几个`)
      }
      commitPrefs({ ...prefs, replayTemplates: next })
      return ok()
    },
    removeReplayTemplate: (name: string) => {
      const prefs = freshPrefs()
      commitPrefs({ ...prefs, replayTemplates: prefs.replayTemplates.filter((item) => item.name !== name) })
    },
    drawingToolsAction: (action: DrawingToolAction) => {
      const prefs = freshPrefs()
      const drawingTools = applyDrawingToolAction(prefs.drawingTools, action)
      if (drawingTools !== prefs.drawingTools) commitPrefs({ ...prefs, drawingTools })
    },
    saveStrategyLayer: (chart: PanelInstance, id: string, script: string, isCurrent: () => boolean) =>
      editLibrary(() => {
        const found = findWidget(store.state.workspace, chart.id)
        const layer = chart.config.layers.find((item) => item.id === id)
        if (!found || found.widget !== chart || !layer?.script || layer.hidden || !isCurrent())
          return fail(t`脚本已在别处修改，请先导出当前内容`)
        if (store.state.archiveStatus === 'invalid' || store.state.trial?.workspaceId === found.workspace.id)
          return fail(t`保存失败，请检查浏览器存储空间`)
        const library = readLibrary(storage, PREFS_STORAGE_KEY)
        const file = library.scripts.find((item) => item.id === layer.scriptId)
        if (layer.scriptId && file?.script !== layer.script) return fail(t`脚本已在别处修改，请先导出当前内容`)
        const updated = file && { ...file, script }
        const available = updated ? new Map([...library.sources, ...scriptSources([updated])]) : library.sources
        return recordedPanelAction(chart.id, { type: 'layer', id, script }, { library, available, file: updated })
      }),
    scriptLibraryAction: (action: ScriptLibraryAction) =>
      editLibrary(() => {
        const library = readLibrary(storage, PREFS_STORAGE_KEY)
        const file = action.type === 'edit' && library.scripts.find((item) => item.id === action.id)
        const conflict =
          file && action.type === 'edit' && file.script !== action.previous && file.script !== action.script
        const suffix = t`（冲突副本）`
        const change: ScriptLibraryAction =
          conflict && action.type === 'edit'
            ? {
                type: 'create',
                name: file.name.slice(0, MAX_SCRIPT_NAME - suffix.length) + suffix,
                language: file.language,
                script: action.script,
              }
            : action
        const result = applyScriptLibraryAction(library.scripts, change, () => `s-${crypto.randomUUID().slice(0, 8)}`)
        if (!result.ok) return fail(result.message)
        writeLibrary(storage, library, result.list)
        applyPrefs({ ...store.state.prefs, scripts: result.list })
        if (result.removed) return { ok: true, removed: result.removed }
        return result.id ? { ok: true, id: result.id } : ok()
      }),
    /** 我的工具（#445）的唯一修改入口：复制自内置工具或另一份我的工具、改名、改参数、删；复制的结果 id 是新工具。 */
    myToolAction: (action: MyToolAction): ActionResult => {
      const prefs = freshPrefs()
      const outcome = applyMyToolAction(prefs.myTools, action, () => crypto.randomUUID().replace(/-/g, '').slice(0, 10))
      if (!outcome.result.ok) return fail(outcome.result.message)
      if (outcome.list !== prefs.myTools) commitPrefs({ ...prefs, myTools: outcome.list })
      return outcome.result.id ? { ok: true, id: outcome.result.id, message: outcome.result.message } : ok()
    },
    /** 自建分析页（#2783）的唯一修改入口：设置 › 自建页面与分析面板（装载失败自动停用）都走它。 */
    userPageAction: (action: UserPageAction): UserPageResult => {
      const prefs = freshPrefs()
      const outcome = applyUserPageAction(
        prefs.userPages,
        action,
        () => crypto.randomUUID().replace(/-/g, '').slice(0, 10),
        Date.now(),
      )
      if (outcome.list !== prefs.userPages) commitPrefs({ ...prefs, userPages: outcome.list })
      return outcome.result
    },
    screenAction: (action: ScreenAction): ActionResult => {
      const prefs = freshPrefs()
      const result = applyScreenAction(prefs.screens, action, () => `scr-${crypto.randomUUID().slice(0, 8)}`)
      if (!result.ok) return fail(result.message)
      commitPrefs({ ...prefs, screens: result.list })
      return result.id ? { ok: true, id: result.id } : ok()
    },
    toggleTimeframeFold: (section: string) => {
      const prefs = freshPrefs()
      const folds = prefs.timeframeFolds
      commitPrefs({
        ...prefs,
        timeframeFolds: folds.includes(section) ? folds.filter((item) => item !== section) : [...folds, section],
      })
    },
    addCustomInterval: (key: string) => {
      const prefs = freshPrefs()
      if (prefs.customIntervals.includes(key) || prefs.customIntervals.length >= MAX_CUSTOM_INTERVALS) return
      commitPrefs({ ...prefs, customIntervals: [...prefs.customIntervals, key] })
    },
    removeCustomInterval: (key: string) => {
      const prefs = freshPrefs()
      if (prefs.customIntervals.includes(key))
        commitPrefs({ ...prefs, customIntervals: prefs.customIntervals.filter((item) => item !== key) })
    },
    /** UI 与 Agent 共用：自选列表的任何修改都只走这里。 */
    watchlistAction,
    setSymbolNote: (symbol: string, text: string): ActionResult => {
      const prefs = freshPrefs()
      const next = writeSymbolNote(prefs.symbolNotes, symbol, text)
      if (typeof next === 'string') return fail(next)
      if (next !== prefs.symbolNotes) commitPrefs({ ...prefs, symbolNotes: next })
      return ok()
    },
    /** 目标组合（决策记录 0022）的任何修改都只走这里；账户的币种与来源读台账，Agent 这一版不开口子。 */
    targetAction: (action: TargetAction): ActionResult => {
      const prefs = freshPrefs()
      const accounts = ledger.queryAll({ kind: 'accounts' }) as Account[]
      const { targets, result } = applyTargetAction(prefs.targets, action, {
        facts: (id) => {
          const account = accounts.find((entry) => entry.id === id)
          return account ? { currency: account.currency, source: account.source } : undefined
        },
        newId: () => `t-${crypto.randomUUID().slice(0, 8)}`,
        now: () => Date.now(),
      })
      if (targets !== prefs.targets) commitPrefs({ ...prefs, targets: [...targets] })
      return result
    },
    /** UI 与 Agent 共用：品种收藏的任何修改都只走这里。 */
    symbolFavoriteAction: (action: SymbolFavoriteAction): ActionResult => {
      const prefs = freshPrefs()
      const { favorites, result } = applySymbolFavoriteAction(prefs.symbolFavorites, action)
      if (favorites !== prefs.symbolFavorites) commitPrefs({ ...prefs, symbolFavorites: [...favorites] })
      return result
    },
    ledger,
    /** A 股看板的稿件（#1802）：早报、复盘总结、明日验证；收稿、接受、改、退回、判定都只经它。 */
    briefs,
    /**
     * 执行客户端（决策记录 0006、0029）：下单、改单、撤单、平仓、全局交易锁、Agent 的待确认订单都只经它发给本机服务里的网关（命令返回 Promise）。
     * 界面用它的全部入口；Agent 只能经 window.katana.execution 读和提交待确认订单。
     */
    execution,
    /**
     * UI 与 Agent 共用：交易台账的任何修改都只走这里（决策记录 0014）。origin 默认是界面；导入器传 import；
     * Agent 传 agent，它的补录进待确认批次，人工接受后才算数。
     */
    ledgerAction: (action: LedgerAction, origin: 'ui' | 'import' | 'agent' = 'ui', agent?: string): LedgerOutcome =>
      ledgerOutcome(ledger.action(action, origin, agent)),
    /**
     * 风险限额的任何修改都只走这里（决策记录 0021）：设、删、确认放宽、取消待生效。界面用它；Agent 只能读
     * （window.katana.risk.status），不能设、改、删限额。存储与越限状态的写入口在 Gateway 里。
     */
    riskAction: (action: RiskActionInput): Promise<RiskResult> => execution.risk.action(action),
    /**
     * UI 与 Agent 共用：价格告警的任何修改都只走这里。告警簿与判定都在本机服务里（决策记录 0041），这里只把修改发过去；
     * 连不上本机服务就回失败，不在页面里存一份。
     */
    alertAction: async (action: AlertAction): Promise<ActionResult> => {
      const outcome = await runAlertAction(action)
      if (outcome.ok) return alertActionResult(outcome.result)
      return {
        ok: false,
        message: outcome.reason === 'offline' ? alertsOffline() : t`本机服务没有接受这次修改`,
      }
    },
    /** 确认门槛（全局一个，图、盘口、仓位簿、下单面板共用）：从存储现读再改。 */
    setConfirmAbove: (value: string) => {
      const prefs = freshPrefs()
      const next = value.trim().slice(0, 24)
      if (prefs.confirmAbove !== next) commitPrefs({ ...prefs, confirmAbove: next })
    },
    /** 「原生随单止盈止损」（全局唯一）：从存储现读再改。 */
    setNativeBracketAttach: (on: boolean) => {
      const prefs = freshPrefs()
      if (prefs.nativeBracketAttach !== on) commitPrefs({ ...prefs, nativeBracketAttach: on })
    },
    /** 当前交易账户（下单面板与盘口共用，#1702）：从存储现读再改。 */
    setTradeAccount: (id: string) => {
      const prefs = freshPrefs()
      // 明确选择下单目标时，所有工作区的账户明细都跟过去。单独查账不改变下单目标。
      if (prefs.tradeAccount !== id || prefs.viewAccount !== id)
        commitPrefs({ ...prefs, tradeAccount: id, viewAccount: id })
    },
    /** 关闭改过的面板前确认（#750）：mute 是对话框里选的「不再询问 / 今天不再问」存下的值，null 是重新打开（设置 › 通用）。 */
    setCloseMute: (mute: CloseMute) => {
      const prefs = freshPrefs()
      if (prefs.closeMute !== mute) commitPrefs({ ...prefs, closeMute: mute })
    },
    /** 工作区教程看过了（#2290）：关掉引导时记 true，首次进工作区不再自动弹。从存储现读再改（别的窗口可能刚改过）。 */
    setWorkspaceTourSeen: (seen: boolean) => {
      const prefs = freshPrefs()
      if (prefs.workspaceTourSeen !== seen) commitPrefs({ ...prefs, workspaceTourSeen: seen })
    },
    /** 显示时区（全局一个，所有面板与图表共用，图表可单独改）：从存储现读再改；不认识的名字不改。 */
    setDisplayZone: (zone: DisplayZone) => {
      const next = parseDisplayZone(zone)
      if (next === null) return
      const prefs = freshPrefs()
      if (prefs.displayZone !== next) commitPrefs({ ...prefs, displayZone: next })
    },
    /** 改一个快捷键（设置 › 快捷键）：keys 是新的键（空数组 = 清除），null 是恢复默认。撞车由设置页先查，这里不拦。 */
    setHotkey: (id: HotkeyId, keys: readonly string[] | null) => {
      const prefs = freshPrefs()
      const hotkeys = bindHotkey(prefs.hotkeys, id, keys)
      if (hotkeys !== prefs.hotkeys) commitPrefs({ ...prefs, hotkeys })
    },
    /** 全部快捷键恢复默认。 */
    resetHotkeys: () => {
      const prefs = freshPrefs()
      if (Object.keys(prefs.hotkeys).length > 0) commitPrefs({ ...prefs, hotkeys: {} })
    },
    /** 界面语言（跟随系统或固定一种）：从存储现读再改；不认识的值不改。 */
    setLanguage: (language: Language) => {
      if (decodeLanguage(language) !== language) return
      const prefs = freshPrefs()
      if (prefs.language !== language) commitPrefs({ ...prefs, language })
    },
    /** 翻译开关（#1506，设置 › 外观）：某一类文案（界面 / 提示 / 新建数据的名字）照当前语言翻（true）还是显示源文（false）。从存储现读再改。 */
    setTranslate: (name: MessageClass, on: boolean) => {
      if (!MESSAGE_CLASSES.includes(name)) return
      const prefs = freshPrefs()
      if (prefs.translate[name] !== on) commitPrefs({ ...prefs, translate: { ...prefs.translate, [name]: on } })
    },
    /** Agent 回复语言（#1506，设置 › 外观）：跟随界面 / 中文 / English；不认识的值不改。从存储现读再改。 */
    setAgentReplyLanguage: (language: AgentReplyLanguage) => {
      if (decodeAgentReplyLanguage(language) !== language) return
      const prefs = freshPrefs()
      if (prefs.agentReplyLanguage !== language) commitPrefs({ ...prefs, agentReplyLanguage: language })
    },
    /** 检查模式（#1469，设置 › 外观）：开了语言清单里多一个伪语言「文案 id」；关的时候正用着它就回「跟随系统」。从存储现读再改。 */
    setInspect: (inspect: boolean) => {
      const prefs = freshPrefs()
      if (prefs.inspect === inspect) return
      const language = !inspect && prefs.language === INSPECT_LOCALE ? DEFAULT_LANGUAGE : prefs.language
      commitPrefs({ ...prefs, inspect, language })
    },
    /** 一批译文一次改完（#1513 导入）：值为 null 是删掉那条覆盖。返回没收的条数：rejected 是超出每种语言条数上限的，tooLong 是单条超长的。从存储现读再改。 */
    setTranslations: (
      locale: Locale,
      changes: Readonly<Record<string, string | null>>,
    ): { rejected: number; tooLong: number } => {
      const prefs = freshPrefs()
      const { overrides, rejected, tooLong } = setOverrides(prefs.translations, locale, changes)
      if (overrides !== prefs.translations) commitPrefs({ ...prefs, translations: overrides })
      return { rejected, tooLong }
    },
    /** 改一条译文（#1461）：locale 这种语言下 id 的译文改成 text；null 是删掉这条覆盖（恢复内置的译文）。从存储现读再改。 */
    setTranslation: (locale: Locale, id: string, text: string | null) => {
      const prefs = freshPrefs()
      const translations = setOverride(prefs.translations, locale, id, text)
      if (translations !== prefs.translations) commitPrefs({ ...prefs, translations })
    },
    /** 提示音的总音量与静音：从存储现读再改（别的标签页可能刚改过）。 */
    setSound: (patch: Partial<SoundSettings>) => {
      const prefs = freshPrefs()
      const sound = decodeSoundSettings({ ...prefs.sound, ...patch })
      if (sound.muted !== prefs.sound.muted || sound.volume !== prefs.sound.volume || sound.set !== prefs.sound.set)
        commitPrefs({ ...prefs, sound })
    },
    /** 一个事件的提示音（开关、选音，#744）：从存储现读再改，只动这一个事件（别的标签页刚改的别的事件不盖掉）。 */
    setSoundEvent: (id: SoundEventId, patch: Partial<EventChoice>) => {
      const prefs = freshPrefs()
      if (patch.sound !== undefined && !allowsSound(patch.sound)) return
      const soundEvents = decodeSoundEvents({ ...prefs.soundEvents, [id]: { ...prefs.soundEvents[id], ...patch } })
      if (!sameSoundEvents(soundEvents, prefs.soundEvents)) commitPrefs({ ...prefs, soundEvents })
    },
    /** 所有事件改回跟随套装；开关和导入过的音频留着。 */
    followSoundSet: () => {
      const prefs = freshPrefs()
      const soundEvents = decodeSoundEvents(
        Object.fromEntries(
          Object.entries(prefs.soundEvents).map(([id, choice]) => [id, { ...choice, sound: 'follow' }]),
        ),
      )
      if (!sameSoundEvents(soundEvents, prefs.soundEvents)) commitPrefs({ ...prefs, soundEvents })
    },
    /** 语音播报的设置（#3048）：从存储现读再改。 */
    setVoice: (patch: Partial<VoicePrefs>) => {
      const prefs = freshPrefs()
      const voice = decodeVoicePrefs({ ...prefs.voice, ...patch })
      if (!sameVoicePrefs(voice, prefs.voice)) commitPrefs({ ...prefs, voice })
    },
    /** 告警的显示与通知设置：从存储现读再改。 */
    setAlertPrefs: (patch: Partial<AlertPrefs>) => {
      const prefs = freshPrefs()
      const alertPrefs = decodeAlertPrefs({ ...prefs.alertPrefs, ...patch })
      if (!sameAlertPrefs(alertPrefs, prefs.alertPrefs)) commitPrefs({ ...prefs, alertPrefs })
    },
    /** 外观（主题、减少透明度）：从存储现读再改。 */
    setAppearance: (patch: Partial<Appearance>) => {
      const prefs = freshPrefs()
      const appearance = decodeAppearance({ ...prefs.appearance, ...patch })
      if (!sameAppearance(appearance, prefs.appearance)) commitPrefs({ ...prefs, appearance })
    },
    /** Agent 连接：连哪一个（同一时间只连一个）、OpenAlice 的地址。地址写错了不改；MCP 收件人不齐整个不生效（不把别的后端冲掉）。 */
    setAgent: (next: AgentPref) => {
      const prefs = freshPrefs()
      const agent = decodeAgentPref({
        connected: next.connected,
        url: normalizeAliceUrl(next.url) ?? prefs.agent.url,
        credential: next.credential,
        ...(next.mcp ? { mcp: next.mcp } : {}),
      })
      // decodeAgentPref 对「连着 mcp 却没有齐全的收件人」落回「没连」：那是要存的就还不是 MCP——
      // 若这与当前不同（比如当前连着别的后端、刚被不齐的收件人顶掉），原样不动，避免误冲。
      const invalidMcp = next.connected === 'mcp' && agent.connected !== 'mcp'
      if (invalidMcp) return
      if (
        agent.connected === prefs.agent.connected &&
        agent.url === prefs.agent.url &&
        agent.credential === prefs.agent.credential &&
        agent.mcp?.name === prefs.agent.mcp?.name &&
        agent.mcp?.createdAt === prefs.agent.mcp?.createdAt
      )
        return
      commitPrefs({ ...prefs, agent })
      if (agent.connected !== prefs.agent.connected)
        log.info(
          'connections.agent',
          agent.connected
            ? `连接 Agent：${agent.connected === 'sim' ? '模拟 Agent' : agent.connected === 'mcp' ? `MCP 对话（${agent.mcp?.name}）` : `OpenAlice（${agent.url}）`}`
            : `断开 Agent：${prefs.agent.connected === 'sim' ? '模拟 Agent' : prefs.agent.connected === 'mcp' ? 'MCP 对话' : 'OpenAlice'}`,
        )
    },
    /** 待确认的动作（权限为「先问」的 Agent 调用，决策记录 0018）。接受与拒绝只在界面里点。 */
    proposals,
    /** Agent 改面板的试穿（决策记录 0037）：试穿只经 guard，接受与还原只在界面里点。 */
    tryOn,
    acceptTrial,
    revertTrial,
    /** 三处待确认（动作、订单、台账批次）读成同一种 PendingItem，最新的在前。界面订阅三个 store 的版本再调它。 */
    pendingItems: pendingList,
    /**
     * 人接受一条待确认（按 PendingItem 的 id 分发）：动作现在才执行；订单交给 Gateway（锁、账户、场所接受时重新校验）；
     * 台账批次入账。只给界面用，不在 window.katana 上（agent/single-gate.test.ts 守着）。
     */
    acceptPending: (id: string): Promise<ActionResult> => decidePending(id, 'accept'),
    /** 人拒绝一条待确认：动作丢掉，订单标未下单，台账批次去掉。 */
    rejectPending: (id: string): Promise<ActionResult> => decidePending(id, 'reject'),
    /**
     * 等得太久没人处理的待确认自动撤回（H04，PENDING_TIMEOUT_MS）：走的是人点「拒绝」同一条路，原因写明是超时，Agent 在 pending() 里读得到。
     * 返回这次撤回了几条。只撤动作：订单归服务那头的 1 小时过期（决策记录 0029），台账补录留给人；接受了正在执行的不动；撤回失败（服务没连上）留着，下一轮再试。
     */
    expirePending: async (at: number = Date.now()): Promise<number> => {
      const minutes = Math.round(PENDING_TIMEOUT_MS / 60_000)
      const reason = t`超过 ${minutes} 分钟没人处理，已自动撤回`
      const results = await Promise.all(
        stalePending(pendingList(), at).map((id) => decidePending(id, 'reject', reason)),
      )
      return results.filter((result) => result.ok).length
    },
    /** 一个 Agent 的授权：每次现读（别的标签页刚改的也算）；没登记过是 undefined。 */
    agentGrant: (key: string): AgentGrant | undefined => freshPrefs().agentPermissions.agents[key],
    /** 第一次连上来的 Agent 登记一条（默认档：只能读界面状态）；已有的原样返回；登记满了返回 null。 */
    registerAgent: (identity: Pick<AgentIdentity, 'kind' | 'name'>): AgentGrant | null => {
      const prefs = freshPrefs()
      const key = agentKey(identity)
      const existing = prefs.agentPermissions.agents[key]
      if (existing) return existing
      if (Object.keys(prefs.agentPermissions.agents).length >= MAX_AGENTS) return null
      const grant = newGrant(identity, Date.now())
      commitPrefs({
        ...prefs,
        agentPermissions: { ...prefs.agentPermissions, agents: { ...prefs.agentPermissions.agents, [key]: grant } },
      })
      log.info('connections.agent', `新的 Agent 连上来：${identity.name}（${identity.kind}），默认只能读界面状态`)
      return grant
    },
    /**
     * 改一个 Agent 的权限：只给界面用，不在 window.katana 上（Agent 不能给自己加权）。从下一次调用起生效；
     * 收回的资源上还在等的待确认，一并标成拒绝。
     */
    setAgentGrant: (key: string, change: { levels?: Partial<Levels>; scope?: AgentScope }): ActionResult => {
      const prefs = freshPrefs()
      const grant = prefs.agentPermissions.agents[key]
      if (!grant) return fail(t`没有这个 Agent`)
      const levels = normalizeLevels({ ...grant.levels, ...change.levels })
      const scope = change.scope === undefined ? grant.scope : normalizeScope(change.scope)
      commitPrefs({
        ...prefs,
        agentPermissions: {
          ...prefs.agentPermissions,
          agents: { ...prefs.agentPermissions.agents, [key]: { ...grant, levels, scope } },
        },
      })
      const revoked = RESOURCES.filter(
        (resource) => clampLevel(resource, levels[resource]) === 'deny' && grant.levels[resource] !== 'deny',
      )
      if (revoked.length > 0) rejectRevoked(key, revoked, t`权限被收回`)
      log.info('connections.agent', `改了 Agent ${grant.name} 的权限`)
      return ok()
    },
    /** 删掉一个 Agent 的登记（它再连上来就是新的，默认档）。 */
    removeAgent: (key: string): ActionResult => {
      const prefs = freshPrefs()
      const grant = prefs.agentPermissions.agents[key]
      if (!grant) return fail(t`没有这个 Agent`)
      const rest = Object.fromEntries(Object.entries(prefs.agentPermissions.agents).filter(([id]) => id !== key))
      commitPrefs({ ...prefs, agentPermissions: { ...prefs.agentPermissions, agents: rest } })
      rejectRevoked(key, RESOURCES, t`权限被收回`)
      log.info('connections.agent', `删掉了 Agent ${grant.name} 的登记`)
      return ok()
    },
    setConnection: (id: string, on: boolean) => {
      if (!isDataSourceId(id)) return
      const before = openSourceIds(store.state.prefs.connections)
      if (before.includes(id) === on) return
      const provider = id.slice('service:'.length)
      if (on) {
        // 只打开公开行情那一条，没有就新建；同一个数据源下带密钥的账户、手动断开的别的连接都不动。
        const existing = publicConnectionOf(store.state.prefs.connections, id)
        const row = existing ?? newPublicConnection(provider)
        if (!row) return
        if (!existing && !changeConnections({ type: 'add', connection: row }, false).ok) return
        if (!changeConnections({ type: 'setOn', id: row.id, on: true }, false).ok) return
      } else
        for (const item of store.state.prefs.connections.filter((connection) => sourceIdOf(connection) === id))
          changeConnections({ type: 'setOn', id: item.id, on: false }, false)
      // 重新打开的数据源不留着上次的请求失败，等这次请求的结果。
      if (on) sourceHealth.ok(provider)
      log.info('connections.data', `${on ? '连接' : '断开'}数据源：${textOf(sourceById(id)?.name ?? id)}`)
      // 看真正连着的数据源：留着服务已不再发布的 id 时，before.length 不为 0，却一个源都没连着。
      if (on && connectedSources(before).length === 0) void seedEmptyWatchlist(id)
    },
    connectionAction,
    /** 本机服务给的连接列表（connection-sync.ts 调）：整份换掉内存里的，不进存档。 */
    receiveConnections: (connections: Connection[]) => {
      store.setState((current) => ({ ...current, prefs: { ...current.prefs, connections } }))
      opening.connected()
    },
    openingConnectionStatus: opening.connected,
    openingConnectionRestored: opening.restored,
    /** 连接动作怎么送到服务：连上服务后由 connection-sync.ts 装上，断了就拿掉。 */
    setConnectionSender: (sender: ConnectionSender | null) => {
      connectionSender = sender
    },
    /** 选一个数据集的来源（#450）；null 是回到自动。 */
    setDatasetSource: (dataset: string, source: string | null) => {
      const prefs = freshPrefs()
      const { [dataset]: _previous, ...rest } = prefs.datasetSources
      const next = source === null ? rest : { ...rest, [dataset]: source }
      const decoded = decodeDatasetChoices(next)
      if (JSON.stringify(decoded) === JSON.stringify(prefs.datasetSources)) return
      commitPrefs({ ...prefs, datasetSources: decoded })
      log.info(
        'connections.data',
        source === null ? `数据集 ${dataset} 的来源改回自动` : `数据集 ${dataset} 的来源选定 ${source}`,
      )
    },
    togglePinned: (workspaceId: string, kind: PanelKind) =>
      update((current) => togglePinned(current, workspaceId, kind)),
    /**
     * 按工作区规格把整个工作区换掉（#659）：分割树、每格的面板、联动组，可带名字与联动同步项。规格要先经 parseWorkspaceSpec 校验。
     * 返回新面板的 id。
     */
    setWorkspaceLayout: (
      workspaceId: string,
      spec: WorkspaceSpec,
      by?: AgentWriter,
    ): { ok: true; ids: string[] } | ActionResult => {
      if (!hasWorkspace(workspaceId)) return fail(t`工作区不存在`)
      return asAgent(by, workspaceId, () =>
        buildWorkspace(workspaceId, spec, (change) => updateLayoutRecorded(workspaceId, change)),
      )
    },
    /**
     * settings 是新面板的初始设置（目录里的内置分析工具入口用它设好工具）；有一项不合法就不加。
     * 默认加成 paneId 那一格的一个页签；分析组件、回测、研究白板加进不够大的格子时另切一条放它（room-for-panel.ts，#2271）。
     */
    addWidget: (
      workspaceId: string,
      paneId: PaneId,
      kind: PanelKind,
      settings: Settings = {},
      by?: AgentWriter,
    ): string | null => {
      if (!isPanelKind(kind)) return null
      const base = newInstanceWith(kind, settings)
      if (!base) return null
      // 新面板跟着这一格当前页签的联动组走，取组眼下的品种（没有联动组就保持不联动、品种为空）。
      const instance = { ...base, ...inheritedLink(store.state.workspace, workspaceId, paneId) }
      // 分析组件、回测、研究白板这类主体是图的面板加进不够大的格子时，另在工作区底边切一条给它（room-for-panel.ts）；其余照旧加成页签。
      const added = asAgent(by, workspaceId, () => ({
        ok: updateLayoutRecorded(workspaceId, (current) => {
          const layout = current.workspaces.find((workspace) => workspace.id === workspaceId)?.layout
          const roomy = layout && placeWithRoom(layout, paneId, instance, `p-${crypto.randomUUID()}`)
          return roomy ? withLayout(current, workspaceId, roomy) : addPaneWidget(current, workspaceId, paneId, instance)
        }),
      }))
      return added.ok ? instance.id : null
    },
    /**
     * 人在界面上点「标为已核对」（#712）：面板（layerId 不给）或它的一个图层，Agent 做的、还没核对的才变。
     * 只给界面：不是面板动作，Agent 的操作表（agent/ops.ts）里没有它（结构测试 single-gate.test.ts 钉死）。Agent 再改就回到未核对。
     */
    verifyAgentWork: (widgetId: string, layerId?: string): ActionResult => {
      const found = findWidget(store.state.workspace, widgetId)
      if (!found) return fail(t`面板不存在`)
      const changed = update((current) =>
        updateWidget(current, widgetId, (widget) => {
          if (layerId === undefined) return verifyMark(widget)
          const layers = widget.config.layers.map((layer) => (layer.id === layerId ? verifyMark(layer) : layer))
          return layers.every((layer, index) => layer === widget.config.layers[index])
            ? widget
            : { ...widget, config: { ...widget.config, layers } }
        }),
      )
      if (!changed) return fail(t`没有要核对的 Agent 标记`)
      log.info(
        'agent',
        `人核对了 Agent 做的${layerId === undefined ? '面板' : '图层'}：${found.widget.title ?? panelName(found.widget.kind)}`,
      )
      return ok()
    },
    /**
     * 在交易日志里打开某个账户的记录（回放交易结束弹窗的「在交易日志里打开」）：当前工作区已有交易日志就切过去，没有就新开一个；
     * 过滤清成只看这个账户、「交易」页并落到这个账户最近开仓的一笔（展开并高亮；focus 也可以给某一笔的 id；一笔从开仓到平完一行；「日志」页是逐条配对，碎）。改设置走 panelAction，跟用户自己点过滤条是同一个入口。
     */
    openInJournal: (accountId: string, focus: string = `last@${Date.now()}`): ActionResult => {
      const target = focusOrAddWidget('journal')
      if (target === null) return fail(t`放不下交易日志：这个窗格的标签满了`)
      const settings: [string, string][] = [
        ['page', 'trips'],
        ['account', accountId],
        ['source', ''],
        ['period', 'all'],
        ['from', ''],
        ['to', ''],
        ['instrument', ''],
        ['playbook', ''],
        // 按 K 线估算的回放账户默认被「成交精度」筛掉：点「在交易日志里打开」就是要看这个账户，两种都算，免得落到空表
        ['fills', 'all'],
        ['trip', ''],
        ['focus', focus],
      ]
      for (const [key, value] of settings) {
        const result = panelAction(target, { type: 'set', key, value })
        if (!result.ok) return result
      }
      return ok()
    },
    /** 本窗口拥有的工作区里的那个面板（别的窗口开着的不算）。 */
    ownWidget: (id: string): PanelInstance | undefined => {
      const found = findWidget(store.state.workspace, id)
      return found && owned().has(found.workspace.id) ? found.widget : undefined
    },
    /** 打开或聚焦某种面板（面板里的「去某某面板」链接用）：已有的切过去，没有就加到当前窗格。结果的 id 是那个面板（报告格子接着改它的设置，#662）。 */
    showPanel: (kind: string): ActionResult => {
      if (kind === 'aliceSession') return { ok: true, id: openChat() }
      if (!isPanelKind(kind)) return fail(t`没有这种面板`)
      const id = focusOrAddWidget(kind)
      return id === null ? fail(t`放不下：这个窗格的标签满了，先关掉一个标签再试`) : { ok: true, id }
    },
    /**
     * 提醒响了点「看图」、提醒面板点一行：让一张图看着这个品种、摆到 at 那一刻。
     * 先找建提醒的那张图（panel，还看着这个品种才算），再找看着这个品种的图，其次第一张图（换品种），都没有就开一张；用到的那张切到前面。结果的 id 是那张图。
     */
    showAlertOnChart: (symbol: string, at: number, panel?: string): ActionResult => {
      const workspace = activeWorkspace(store.state.workspace)
      const replay = currentReplay()
      // 回放中的图（单图回放的那张、全部图表回放时的每一张）显示的是历史行情，提醒是实时的：不拿来看，也不改它的品种。
      const charts = workspace.layout.panes.flatMap((pane) =>
        pane.widgets.flatMap((widget, index) =>
          widget.kind === 'chart' && !replayFollows(replay, widget.id) ? [{ pane, index, widget }] : [],
        ),
      )
      // 先选定一张目标图：同品种的实时图 → 没分组的实时图 → 新开一张不分组的。分了组的图绝不改品种、不改组（它和下单面板等联动着）。
      // 指标、画线的提醒先认建它的那张图（panel，还看着这个品种才算）。
      const hit =
        charts.find((item) => item.widget.id === panel && item.widget.symbol === symbol) ??
        charts.find((item) => item.widget.symbol === symbol) ??
        charts.find((item) => item.widget.group === null)
      let id: string
      const reveal = (current: WorkspaceState, paneId: PaneId) => {
        const max = current.workspaces.find((item) => item.id === workspace.id)?.layout.maximizedPaneId
        return max && max !== paneId ? togglePaneMaximize(current, workspace.id, max) : current
      }
      if (hit) {
        update((current) => selectPaneWidget(reveal(current, hit.pane.id), workspace.id, hit.pane.id, hit.index))
        id = hit.widget.id
      } else {
        if (replay?.scope === 'all') return fail(t`正在回放全部图表：先退出回放，再看这条提醒的图`)
        // 新开的图不加入任何联动组，所以不会碰含回放图的组
        const instance = { ...newInstance('chart'), group: null }
        const paneId = workspace.layout.focusedPaneId
        const added = update((current) => addPaneWidget(reveal(current, paneId), workspace.id, paneId, instance))
        if (!added) return fail(t`放不下图表：这个窗格的标签满了`)
        id = instance.id
      }
      // 旧待办作废（换品种之前先清），再只换这一张的品种，最后写新待办：图能画了取走一次。
      dropLook(id)
      if (!hit || hit.widget.symbol !== symbol) {
        const unknown = unknownSymbol(symbol, openSourceIds(store.state.prefs.connections))
        if (unknown) return fail(unknown)
        update((current) => setWidgetSymbolSolo(current, id, symbol))
        const prefs = freshPrefs()
        commitPrefs({ ...prefs, recentSymbols: recordSymbolChange(prefs.recentSymbols, symbol) })
      }
      const widget = findWidget(store.state.workspace, id)?.widget
      requestLook(id, {
        symbol,
        at,
        view: () => {
          const now = findWidget(store.state.workspace, id)?.widget
          return viewOf(now?.config.settings ?? widget?.config.settings ?? {}, symbol)
        },
      })
      return { ok: true, id }
    },
    // TradingView 图表右键选价（2026-12-22 核对）。价格只导入草稿，买卖方向和提交始终由用户决定。
    openOrderTicket: (chartId: string, quote: TicketPrice): ActionResult => {
      const source = findWidget(store.state.workspace, chartId)
      if (
        !source ||
        source.widget.kind !== 'chart' ||
        source.widget.symbol !== quote.instrument ||
        source.workspace.id !== store.state.workspace.activeWorkspaceId
      )
        return fail(t`图表品种已变化，请重新选择价格`)
      if (source.widget.group !== quote.group) return fail(t`图表联动组已变化，请重新选择价格`)
      const accounts = ledger.queryAll({ kind: 'accounts' }) as Account[]
      const selected = pickTradeAccount(tradableAccounts({ execution }, accounts), store.state.prefs.tradeAccount)
      if (selected?.source !== 'paper' || selected.id !== quote.accountId)
        return fail(t`模拟账户已变化，请重新选择价格`)
      if (!(Number(quote.price) > 0) || !Number.isFinite(Number(quote.price))) return fail(t`价格须为正数`)
      const { layout, id: ws } = source.workspace
      const items = layout.panes.flatMap((pane) => pane.widgets.map((widget, index) => ({ pane, widget, index })))
      const origin = items.find(({ widget }) => widget.id === chartId)!
      // 独立图只向独立票据带价，不替用户加入联动组。
      const tickets = items.filter(({ widget }) => widget.kind === 'orderTicket' && widget.group === quote.group)
      const matching = tickets.filter(({ widget }) => widget.symbol === quote.instrument)
      const candidates = matching.length ? matching : tickets.filter(({ widget }) => widget.symbol === null)
      const target =
        candidates.find(({ pane, index }) => pane.id !== origin.pane.id && pane.activeWidgetIndex === index) ??
        candidates[0]
      const ticket = target?.widget ?? newInstance('orderTicket')
      if (!target) {
        const placed = updateLayoutRecorded(ws, (current) =>
          placeWidgetBeside(current, ws, origin.pane.id, ticket, `p-${crypto.randomUUID()}`),
        )
        if (!placed) return fail(t`放不下：格子与这个格子的标签都满了`)
      } else {
        update((current) => {
          const max = layout.maximizedPaneId
          const visible = max && max !== target.pane.id ? togglePaneMaximize(current, ws, max) : current
          return selectPaneWidget(visible, ws, target.pane.id, target.index)
        })
      }
      if (ticket.group !== quote.group) {
        const result = panelAction(ticket.id, { type: 'group', group: quote.group })
        if (!result.ok) return result
      }
      if (findWidget(store.state.workspace, ticket.id)?.widget.symbol !== quote.instrument) {
        const result = panelAction(ticket.id, { type: 'symbol', symbol: quote.instrument })
        if (!result.ok) return result
      }
      const { tradeAccount } = store.state.prefs
      ticketPrices.send(ticket.id, quote, () => {
        const { workspace, prefs } = store.state
        if (workspace.activeWorkspaceId !== ws || prefs.tradeAccount !== tradeAccount) return false
        return [chartId, ticket.id].every((id) => {
          const found = findWidget(workspace, id)
          return (
            found?.workspace.id === ws && found.widget.group === quote.group && found.widget.symbol === quote.instrument
          )
        })
      })
      return { ok: true, id: ticket.id }
    },
    /**
     * 打开帮助（#1462）：address 是 `help:<文档名>#<锚点>`（见 panels/help/help-address.ts），文档名为空是目录页。
     * 当前工作区已有帮助面板就切过去复用，没有就加到焦点窗格；文档名、锚点走面板自己的设置（panelAction），跟面板里点链接是同一个入口。
     */
    openHelp: (address: string): ActionResult => {
      const target = parseHelpAddress(address)
      if (target === null) return fail(t`帮助地址不对：${address}`)
      if (target.doc !== '' && !isHelpDoc(target.doc)) {
        const { doc } = target
        return fail(t`没有这篇帮助文档：${doc}`)
      }
      const id = focusOrAddWidget('help')
      if (id === null) return fail(t`放不下：这个窗格的标签满了`)
      for (const [key, value] of [
        ['anchor', target.anchor],
        ['doc', target.doc],
      ] as const) {
        const result = panelAction(id, { type: 'set', key, value })
        if (!result.ok) return result
      }
      postReveal(id)
      return { ok: true, id }
    },
    chat,
    openChat,
    hideChat,
    revealWidget: async (workspaceId: string, widgetId: string, kind: string): Promise<ActionResult> => {
      const locate = () => {
        const workspace = store.state.workspace.workspaces.find((w) => w.id === workspaceId)
        const pane = workspace?.layout.panes.find((p) => p.widgets.some((w) => w.id === widgetId && w.kind === kind))
        if (!workspace || !pane) return null
        return { pane, index: pane.widgets.findIndex((w) => w.id === widgetId), max: workspace.layout.maximizedPaneId }
      }
      if (!locate()) return fail(t`面板不存在`)
      if (store.state.workspace.activeWorkspaceId !== workspaceId) {
        const switched = await requestWorkspace(workspaceId)
        if (!switched.ok) return switched
      }
      const target = locate()
      if (!target) return fail(t`面板不存在`)
      const { pane, index, max } = target
      update((current) =>
        selectPaneWidget(
          max && max !== pane.id ? togglePaneMaximize(current, workspaceId, max) : current,
          workspaceId,
          pane.id,
          index,
        ),
      )
      hideChat()
      return ok()
    },
    askAgent: (text: string | null, source?: string): ActionResult => {
      const id = openChat()
      if (text !== null) postDraft(id, text, source ?? null)
      return ok()
    },
    /**
     * 在一个面板旁边开一个新面板（对话里「放到工作区」用，#182）：切开那个面板的格子放在它右边；
     * 格子已经太多切不开时放进同一格当一个新标签。设置先过新面板自己的校验，有一项不合法就不开。结果的 id 是新面板。
     */
    placePanel: (besideId: string, kind: PanelKind, settings: Settings = {}): ActionResult => {
      const floating = chat.state.widget?.id === besideId
      const workspace = floating
        ? activeWorkspace(store.state.workspace)
        : findWidget(store.state.workspace, besideId)?.workspace
      if (!workspace) return fail(t`面板不存在`)
      if (!isPanelKind(kind)) return fail(t`没有这种面板`)
      const spec = specFor(kind)
      let instance = newInstance(kind)
      for (const [key, value] of Object.entries(settings)) {
        const config = setSetting(spec, instance.config, key, value)
        if (typeof config === 'string') return fail(config)
        instance = { ...instance, config }
      }
      const workspaceId = workspace.id
      const pane = workspace.layout.panes.find((item) =>
        floating ? item.id === workspace.layout.focusedPaneId : item.widgets.some((widget) => widget.id === besideId),
      )
      if (!pane) return fail(t`面板不存在`)
      const placed = updateLayoutRecorded(workspaceId, (current) =>
        placeWidgetBeside(current, workspaceId, pane.id, instance, `p-${crypto.randomUUID()}`),
      )
      return placed ? { ok: true, id: instance.id } : fail(t`放不下：格子与这个格子的标签都满了`)
    },
    replaceWidget: (workspaceId: string, paneId: PaneId, kind: PanelKind, settings: Settings = {}) => {
      const instance = isPanelKind(kind) ? newInstanceWith(kind, settings) : null
      return (
        instance !== null &&
        updateLayoutRecorded(workspaceId, (current) => replacePaneWidget(current, workspaceId, paneId, instance))
      )
    },
    selectWidgetTab: (workspaceId: string, paneId: PaneId, index: number) =>
      update((current) => selectPaneWidget(current, workspaceId, paneId, index)),
    closeWidgetTab: (workspaceId: string, paneId: PaneId, index: number) =>
      updateLayoutRecorded(workspaceId, (current) => closePaneWidget(current, workspaceId, paneId, index)),
    focusPane: (workspaceId: string, paneId: PaneId) => update((current) => focusPane(current, workspaceId, paneId)),
    closePane: (workspaceId: string, paneId: PaneId) =>
      updateLayoutRecorded(workspaceId, (current) => closePane(current, workspaceId, paneId)),
    cloneWidget: (workspaceId: string, paneId: PaneId) =>
      updateLayoutRecorded(workspaceId, (current) =>
        clonePaneWidget(current, workspaceId, paneId, `p-${crypto.randomUUID()}`),
      ),
    closeOtherPanes: (workspaceId: string, paneId: PaneId) =>
      updateLayoutRecorded(workspaceId, (current) => isolatePane(current, workspaceId, paneId)),
    closeAllPanes: (workspaceId: string, paneId: PaneId) =>
      updateLayoutRecorded(workspaceId, (current) => isolatePane(current, workspaceId, paneId, true)),
    copyWidgetToWorkspace: (workspaceId: string, paneId: PaneId, id: string) =>
      update((current) => copyPaneToWorkspace(current, workspaceId, paneId, id)),
    resizeWorkspace: (workspaceId: string, ratio: number, path: number[] = []) =>
      updateLayoutRecorded(
        workspaceId,
        (current) => setSplitRatio(current, workspaceId, ratio, path),
        `ratio:${path.join('.')}`,
      ),
    /**
     * 把面板拖到别的格子的某个区（#1840）：zone 是上 / 下 / 左 / 右（把目标格子一分为二放进去）或中间（并成标签）。
     * 界面拖标题与 Agent 的 movePanel 走同一个入口；options.size 是界面给的目标格子像素宽高（放不下就拒绝），options.index 是并成标签时插在哪。
     * 没动（面板或格子不存在、拖在原地、放不下、窗格或标签满了）返回 { ok: false }。
     */
    movePanel: (
      widgetId: string,
      targetPaneId: PaneId,
      zone: DockSide,
      options?: { size?: { width: number; height: number }; index?: number },
    ): ActionResult => {
      const workspaceId = findWidget(store.state.workspace, widgetId)?.workspace.id ?? ''
      const moved = updateLayoutRecorded(workspaceId, (current) =>
        movePanel(current, widgetId, targetPaneId, zone, `p-${crypto.randomUUID()}`, options),
      )
      return moved ? { ok: true } : fail(t`没有移动：面板或格子不存在、拖在原地、放不下，或格子已满`)
    },
    /**
     * 从面板目录把一个新面板拖到某格的某个区（#2280）：落点与 movePanel 相同（边区切开、中间并成标签），见 catalog-drop.ts。
     * 新面板跟 addWidget 一样过设置校验、跟着目标格子当前页签的联动组走。返回新面板的 id，放不下是 null。
     */
    dropNewWidget: (
      workspaceId: string,
      targetPaneId: PaneId,
      zone: DockSide,
      kind: PanelKind,
      settings: Settings = {},
      options?: { size?: { width: number; height: number }; index?: number },
    ): string | null => {
      const base = isPanelKind(kind) ? newInstanceWith(kind, settings) : null
      if (!base) return null
      const instance = { ...base, ...inheritedLink(store.state.workspace, workspaceId, targetPaneId) }
      const placed = updateLayoutRecorded(workspaceId, (current) =>
        placeNewPanel(current, workspaceId, instance, targetPaneId, zone, `p-${crypto.randomUUID()}`, options),
      )
      return placed ? instance.id : null
    },
    movePane: (workspaceId: string, paneId: PaneId, direction: PaneDirection) =>
      updatePaneLayout(workspaceId, (current) => movePane(current, workspaceId, paneId, direction)),
    /** 合并相邻格子（#2295，KatanaUI#107 差距表第 5 项）：这一格吞掉那个方向上共用一整条边的格子，面板并成标签；合不了返回 false、不动。 */
    mergePane: (workspaceId: string, paneId: PaneId, direction: PaneDirection) =>
      updatePaneLayout(workspaceId, (current) => mergePane(current, workspaceId, paneId, direction)),
    /** 拆分格子：这一格一分为二，右 / 下多出一个空格子；窗格满了返回 false、不动。 */
    splitPane: (workspaceId: string, paneId: PaneId, side: 'right' | 'down') =>
      updatePaneLayout(workspaceId, (current) =>
        splitPane(current, workspaceId, paneId, side, `p-${crypto.randomUUID()}`),
      ),
    requestWorkspace,
    openCompare,
    /** 界面登记「请切到工作区」的处理（可以返回 Promise：切换走完才结束）；返回注销函数。 */
    /** 恢复、导入时画线合起来存不下、绘图同步被关掉时通知；返回取消订阅。 */
    onDrawingSyncDropped: (listener: () => void) => {
      syncDroppedListeners.add(listener)
      return () => void syncDroppedListeners.delete(listener)
    },
    onWorkspaceRequest: (listener: (id: string) => unknown) => {
      workspaceRequests.add(listener)
      return () => void workspaceRequests.delete(listener)
    },
    maximizePane: (workspaceId: string, paneId: PaneId) =>
      update((current) => togglePaneMaximize(current, workspaceId, paneId)),
    unfoldMarket: (workspaceId: string) =>
      updateLayoutRecorded(workspaceId, (current) => {
        const before = current.workspaces.find((item) => item.id === workspaceId)?.layout
        if (!before) return current
        const layout = unfoldMarket(before, `p-${crypto.randomUUID()}`)
        return layout === before ? current : withLayout(current, workspaceId, layout)
      }),
    /** 套用多图排列预设（顶栏「布局」菜单，#706）：图表那块按预设分格，多的格子放空图；放不下（窗格或标签超上限）返回 false、不动。 */
    applyLayoutPreset: (workspaceId: string, preset: LayoutPresetId) =>
      updateLayoutRecorded(workspaceId, (current) =>
        applyLayoutPreset(
          current,
          workspaceId,
          preset,
          Array.from({ length: presetCount(preset) }, () => `p-${crypto.randomUUID()}`),
          () => newInstance('chart'),
        ),
      ),
    /** 撤销、重做这个工作区的上一步布局改动（#2278）：拆分、移动、关闭、套预设、换面板、加面板、改分割比例、恢复默认布局。 */
    undoLayout: (workspaceId: string): ActionResult => stepLayoutHistory(workspaceId, 'undo'),
    redoLayout: (workspaceId: string): ActionResult => stepLayoutHistory(workspaceId, 'redo'),
    /**
     * 恢复默认布局（#2278）：按工作区的来源（origin）换回新建时的格子与面板，默认工作区回到首屏的默认布局，从模板建的回到那份模板，
     * 从我的模板建的回到存模板时的样子（面板换新 id，#2279）。
     * 名字、联动同步项不动。来源不知道（空白新建、旧存档）或模板已经没了时不动、返回原因。恢复算一步布局改动，可以撤销。
     */
    resetLayout: (workspaceId: string): ActionResult => {
      const workspace = store.state.workspace.workspaces.find((item) => item.id === workspaceId)
      if (!workspace) return fail(t`工作区不存在`)
      const reason = resetBlocker(workspace)
      if (reason !== null || !workspace.origin) return fail(reason ?? t`工作区不存在`)
      const origin = workspace.origin
      const template =
        origin.kind === 'template' ? WORKSPACE_TEMPLATES.find((item) => item.id === origin.template) : undefined
      const saved = origin.kind === 'myTemplate' ? myTemplateById(origin.template) : undefined
      const mine = saved ? myTemplateWorkspace(saved) : null
      const layout = mine
        ? freshLayout(mine.layout)
        : template
          ? buildLayout(template.spec(), (kind, settings) =>
              deskPanel(
                settings ? (newInstanceWith(kind, settings) ?? newInstance(kind)) : newInstance(kind),
                template.id,
              ),
            )
          : defaultLayout()
      updateLayoutRecorded(workspaceId, (current) => withLayout(current, workspaceId, layout))
      log.info('workspace', `恢复默认布局：${workspaceName(workspaceId)}`)
      return ok()
    },
    /** 这个工作区为什么不能「恢复默认布局」（菜单项置灰时的说明）；能恢复是 null。 */
    resetLayoutBlocker: (workspaceId: string): string | null => {
      const workspace = store.state.workspace.workspaces.find((item) => item.id === workspaceId)
      return workspace ? resetBlocker(workspace) : t`工作区不存在`
    },
    saveArchive: (): boolean => {
      if (store.state.archiveStatus === 'invalid') return false
      const saved = persistWhole()
      store.setState((current) => ({ ...current, archiveStatus: saved ? 'saved' : 'unsaved' }))
      if (saved) log.info('workspace', '存档已保存到本机')
      else log.error('workspace', '存档保存失败：本机存储不可用')
      return saved
    },
    resetArchive: (): boolean => {
      const saved = persistWhole()
      store.setState((current) => ({ ...current, archiveStatus: saved ? 'saved' : 'invalid' }))
      if (saved) log.warn('workspace', '存档已重置：原来读不出来的存档被当前工作区覆盖')
      else log.error('workspace', '存档重置失败：本机存储不可用')
      return saved
    },
  }
}

export type ConsoleController = ReturnType<typeof createConsoleController>
