// SPDX-License-Identifier: AGPL-3.0-only
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  MenuItemHint,
  MenuItemLabel,
  useHoverOpen,
} from '@katana-ui/react'
import { msg, t } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { openSourceIds } from '../../connections/connection'
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Info,
  Link,
  Lock,
  Magnet,
  Newspaper,
  PenLine,
  Settings2,
  Star,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react'
import {
  Fragment,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import {
  attachDatafeed,
  type Adjust,
  DRAWING_HIT,
  type Datafeed,
  type FeedStatus,
  type PaneInfo,
  type ScaleSide,
  type StudyReadout,
} from '@katanaview/chart'
import { useSelector } from '@tanstack/react-store'
import { matchHotkey } from '../../hotkeys/match'
import { useDirectory } from '../../connections/data-sources'
import { sourceFor } from '../../connections/sources'
import { Badges } from '../../ui/Badges'
import { Led } from '../../ui/Led'
import { usePanelHost } from '../kit/host'
import { AgentMark } from '../../ui/AgentMark'
import { askAgent } from '../kit/ask-agent'
import { useFlow } from '../kit/flow-client'
import { MenuEntries } from '../kit/MenuEntries'
import { PanelState } from '../kit/PanelState'
import { resolveSymbol, useResolvedSymbol, type ResolvedSymbol } from '../kit/resolve-symbol'
import { SymbolState } from '../kit/SymbolState'
import type { Layer, MenuEntry, PanelContext } from '../kit/types'
import { Button } from '../../ui/Button'
import { iconButtonClass } from '../../ui/IconButton'
import { Keys } from '../../ui/Keys'
import { Tooltip } from '../../ui/Tooltip'
import {
  ALL_DRAWING_TOOLS,
  CURSOR_GROUP,
  GLYPH_TOOLS,
  placementHint,
  hotkeyDrawTool,
  visibleTools,
  type DrawingGroup,
} from './drawings'
import { FavoritesToolbar } from './FavoritesToolbar'
import { FontIconPicker } from './FontIconPicker'
import { ChartHover } from './ChartHover'
import { ChartHud } from './ChartHud'
import { HudStack } from './HudStack'
import { useCornerClearance } from './use-hud-inset'
import { DataWindow } from './DataWindow'
import { NewsRail } from './NewsRail'
import { newsNoteCompact, useNewsNote } from './news-rail'
import { useWidthOf } from './use-width-of'
import { chartModeOf, runChartModeKey } from './chart-keys'
import { ChartAccountStrip } from './ChartAccountStrip'
import { ChartTradeBar } from './ChartTradeBar'
import { noteLastClose } from './last-close'
import { IntervalInputDialog } from './IntervalInputDialog'
import { useIntervalInput } from './use-interval-input'
import { useChartZone } from '../kit/chart-zone'
import {
  fillOrdersAt,
  orderTicketEntry,
  traceEntries,
  tradeLineEntries,
  tradeOrderEntries,
  tradeScopeNow,
} from './trade-menu'
import { requestPositionAction } from '../kit/position-action'
import { noteResult } from '../kit/trade-note'
import { ToolIcon } from './ToolIcon'
import { indicatorDef } from './indicators'
import { translateText } from '../../i18n/translate-message'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { symbolCode, symbolTip } from '../kit/symbol-identity'
import { tradesRoundTheClock, type Instrument } from '@katanaview/market/instruments'
import { type MarketStatus } from '@katanaview/market/market-status'
import { synthesisBase } from '@katanaview/market/resample-feed'
import { VenueLogo } from '../../ui/VenueLogo'
import { RollingText } from '../../ui/RollingText'
import {
  chartBarCount,
  chartLastPrice,
  chartPrecision,
  chartPriceAt,
  chartPricePending,
  chartHitAt,
  chartMarkAt,
  chartRegionAt,
  chartBarSpanAt,
  exportChartData,
  isNativeSeries,
  LiveChart,
  saveScreenshot,
  type ChartConnect,
  type CompareFeed,
  type LegendValues,
} from './LiveChart'
import { compareViews, isCompare } from './compare'
import { clearFocusedTrip } from './focused-trip'
import { connectChart, setViewNote, useViewNote } from './go-to'
import {
  cloneDrawings,
  copySelected,
  drawingLayers,
  liveDrawings,
  pasteClipboard,
  removeAllDrawings,
  selectedDrawings,
  selectionChanged,
} from './chart-drawings'
import { SelectedToolbar } from './SelectedToolbar'
import { useLiveDrawings, usePublishObjects } from './use-publish-objects'
import { liveCharts } from './live-charts'
import { chartAskText, volumeUnitOf } from './chart-ask'
import { ZoomBox } from './ZoomBox'
import { contextEntries, indicatorLayers, removeDrawingsAndIndicators } from './context-menu'
import { copyText } from './copy-price'
import { RangeBar } from './RangeBar'
import { IntradayLimit } from './IntradayLimit'
import { stepPickedDay } from './use-trade-day-pick'
import { intradayCaption, isIntradayMode, useIntradayView } from './intraday-view'
import { useSmallChart } from './use-small-chart'
import { adjustBlocked, adjustSetting, effectiveAdjust, rescaledNow } from './adjust-mode'
import { ReplayBar } from './ReplayBar'
import { ReplayStatus, useFollowsReplay } from './ReplayStatus'
import { currentReplay } from '../../connections/replay'
import { stepForward, togglePlay } from './replay-session'
import { chartRule, CHART_TYPES, labelOf, orderFlowWindow, priceStep, tradesFor, type PriceGrid } from './shared'
import { barReadout, compareText, layerTitle, layerValues } from './readout'
import { useReadoutMode } from './use-readout-mode'
import { useMarketStatus } from '../kit/use-market-status'
import { MARKET_STATUS_LED, marketStatusName, marketStatusTitle, quoteDelayText } from '../kit/market-status'
import type { ReadoutMove } from './readout-mode'
import { indicatorBackground, legendItems, legendTitle } from './status-line'
import { layerDef, scriptTexts, studySpecs } from './studies'
import { LegendFeed } from './LegendFeed'
import { LegendInterval } from './LegendInterval'
import { ChartSummary } from './ChartSummary'
import { createLegendStore } from './legend-store'
import { frameTag } from './frame-tag'
import { chooseTimeframe, hideEntries, set, timeframeLabel, toggle, valuesTooltipEntry } from './shared'
import { priceAxisEntries, priceScaleSide, secondaryAxisEntries } from './price-scale'
import { timeAxisEntries } from './time-axis-menu'
import { chooseInterval, favoriteForDigit } from './timeframes'
import { useDerivativesFeed } from './derivatives-feed'
import { attachTradeBars, type ChartStatus } from './trade-feed'

// 图表主体：左侧绘图栏（工具清单 ATAS，轨的行为照 OpenMarket）+ 绘图区（图例行照 OpenMarket，右键照 TradingView）+ 价格轴 / 时间轴。
// 没有行情连接就只有空的坐标区和状态说明，不画网格、不画样本 K 线。

type Armed = { tool: string; sticky: boolean; glyph?: string } | null

/** 绘图栏上的组：正式构建不列还画不了的工具（#722）。 */
const RAIL_GROUPS = visibleTools(import.meta.env.PROD)

/**
 * 组按钮照 OpenMarket：悬停展开、单击用这一组上次用的工具、双击常驻；展开菜单每行显示快捷键和收藏星。
 * 有子菜单的组平时只在右下角留一个小三角；鼠标移到这一格上，按钮右边淡入一个展开箭头（TradingView 左栏的做法，用户 2026-10-17 描述；
 * TradingView 帮助中心「Drawing tools available on TradingView」2026-10-17 读过，没写这个细节：待核对），点它直接展开菜单，不必等悬停。
 */
function GroupButton({
  group,
  ctx,
  armed,
  onArm,
  lastUsed,
  onLastUsed,
}: {
  group: DrawingGroup
  ctx: PanelContext
  armed: Armed
  onArm: (armed: Armed) => void
  lastUsed: string
  onLastUsed: (tool: string) => void
}) {
  const { t } = useLingui()
  const favorites = ctx.settings.drawingFavorites as string[]
  const current = group.tools.find((tool) => tool.id === lastUsed) ?? group.tools[0]
  const active = armed !== null && group.tools.some((tool) => tool.id === armed.tool)
  // 悬停 250ms 展开组菜单，离开立刻收（#1832：0 关）。触发件到菜单之间 4px 的空隙由 panel.css 里 .kc-rail-tool[aria-expanded] 的透明桥盖住：
  // 指针穿过空隙时仍在触发件上，进了菜单就取消待收的计时，不靠延时。
  const { open, onOpenChange, onCloseAutoFocus, hover } = useHoverOpen({ openDelay: 250, closeDelay: 0 })
  // 字形工具一点就开选字形的面板；悬停的延时还没到时展开的菜单会盖在面板上，所以点过之后到鼠标移开前不再悬停展开。
  const pickedByClick = useRef(false)
  return (
    <div className="kc-rail-group">
      <DropdownMenu
        modal={false}
        open={open}
        onOpenChange={(next) => {
          if (next && pickedByClick.current) return
          onOpenChange(next)
        }}
      >
        {/* 提示（#720）：当前工具的名字与快捷键；悬停先展开的组菜单（每行也有名字与键）开着时不出，键盘移到这里时出 */}
        <Tooltip side="right" label={current.name} hotkey={current.action} disabled={open}>
          <DropdownMenuTrigger
            className={`kc-rail-tool${active ? ' is-on' : ''}${active && armed?.sticky ? ' is-sticky' : ''}`}
            aria-label={t`${group.title()}：${current.name}`}
            // 点击和 Enter / 空格是「选这个工具」，不是开关菜单：Radix 的触发器在按下时就切换菜单、Enter / 空格也切换，这里都拦下。
            onPointerDown={(event) => {
              if (event.button === 0) event.preventDefault()
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                event.currentTarget.click()
              }
            }}
            onKeyUp={(event) => {
              if (event.key === ' ') event.preventDefault()
            }}
            onPointerEnter={(event) => {
              if (!pickedByClick.current) hover.onPointerEnter(event)
            }}
            onPointerLeave={(event) => {
              pickedByClick.current = false
              hover.onPointerLeave(event)
            }}
            onClick={() => {
              if (current.id in GLYPH_TOOLS) {
                pickedByClick.current = true
                onOpenChange(false)
              }
              onArm(active && !armed?.sticky ? null : { tool: current.id, sticky: false })
            }}
            onDoubleClick={() => onArm({ tool: current.id, sticky: true })}
          >
            <ToolIcon id={current.id} />
            {group.tools.length > 1 && <span className="kc-rail-corner" aria-hidden="true" />}
          </DropdownMenuTrigger>
        </Tooltip>
        <DropdownMenuContent
          side="right"
          align="start"
          sideOffset={4}
          aria-label={group.title()}
          {...hover}
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <DropdownMenuLabel>{group.title()}</DropdownMenuLabel>
          {group.tools.map((tool, at) => {
            const starred = favorites.includes(tool.id)
            const heading = tool.section && tool.section !== group.tools[at - 1]?.section ? tool.section : null
            return (
              <Fragment key={tool.id}>
                {heading && group.tools.some((item) => item.section !== tool.section) && (
                  <DropdownMenuLabel>{heading()}</DropdownMenuLabel>
                )}
                <div className="kc-tool-menu-row">
                  <DropdownMenuItem
                    onSelect={() => {
                      onLastUsed(tool.id)
                      onArm({ tool: tool.id, sticky: false })
                    }}
                  >
                    <MenuItemLabel>
                      <ToolIcon id={tool.id} />
                      {tool.name}
                    </MenuItemLabel>
                    {!tool.kind && !tool.overlay && (
                      <MenuItemHint>
                        <Trans>未实装</Trans>
                      </MenuItemHint>
                    )}
                    {tool.hotkey && <Keys combo={tool.hotkey} />}
                  </DropdownMenuItem>
                  <DropdownMenuCheckboxItem
                    bare
                    className="kc-pin-item"
                    checked={starred}
                    onSelect={(event) => event.preventDefault()}
                    aria-label={starred ? t`取消收藏：${tool.name}` : t`收藏：${tool.name}`}
                    onCheckedChange={() =>
                      set(
                        ctx,
                        'drawingFavorites',
                        starred ? favorites.filter((id) => id !== tool.id) : [...favorites, tool.id],
                      )
                    }
                  >
                    <Star />
                  </DropdownMenuCheckboxItem>
                </div>
              </Fragment>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      {group.tools.length > 1 && (
        <Tooltip side="right" label={t`展开${group.title()}`} disabled={open}>
          <button
            type="button"
            className="kc-rail-expand"
            aria-label={t`展开${group.title()}`}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => onOpenChange(true)}
          >
            <ChevronRight />
          </button>
        </Tooltip>
      )}
    </div>
  )
}

function RailMenu({
  label,
  icon,
  entries,
  pressed,
}: {
  label: string
  icon: ReactNode
  entries: MenuEntry[]
  pressed?: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <Tooltip side="right" label={label} disabled={open}>
        <DropdownMenuTrigger className={`kc-rail-tool${pressed ? ' is-on' : ''}`} aria-label={label}>
          {icon}
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent side="right" align="end" sideOffset={4} aria-label={label}>
        <MenuEntries entries={entries} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** 左轨自上而下照 OpenMarket：光标 · 各绘图组 · 测量 · 磁吸 · 保持绘图 · 锁 · 隐藏 · 清除 · 收藏条 · 收起。 */
const DRAWING_SYNC_LABELS = { off: msg`不同步`, layout: msg`布局内同步`, global: msg`全局同步` } as const

function DrawingRail({ ctx, armed, onArm }: { ctx: PanelContext; armed: Armed; onArm: (armed: Armed) => void }) {
  const { t } = useLingui()
  const [lastUsed, setLastUsed] = useState<Record<string, string>>({})
  const { settings } = ctx
  const layers = ctx.instance.config.layers.length
  const drawings = useLiveDrawings(ctx.instance.id)
  const removable = drawings.filter((d) => d.locked !== true).length
  if (settings.railCollapsed === true) {
    return (
      <Tooltip side="right" label={t`展开绘图栏`}>
        <button
          type="button"
          className="kc-rail-restore"
          aria-label={t`展开绘图栏`}
          onClick={() => set(ctx, 'railCollapsed', false)}
        >
          <ChevronRight />
        </button>
      </Tooltip>
    )
  }
  const group = (item: DrawingGroup) => (
    <GroupButton
      key={item.id}
      group={item}
      ctx={ctx}
      armed={armed}
      onArm={onArm}
      lastUsed={lastUsed[item.id] ?? item.tools[0].id}
      onLastUsed={(tool) => setLastUsed({ ...lastUsed, [item.id]: tool })}
    />
  )
  const magnet = settings.magnet as string
  const cursorName = CURSOR_GROUP.tools.find((tool) => tool.id === settings.cursor)?.name ?? t`十字线`
  const magnetName = magnet === 'off' ? t`关` : magnet === 'weak' ? t`弱` : t`强`
  return (
    <nav className="kc-drawing-rail" aria-label={t`绘图栏`}>
      <RailMenu
        label={t`光标：${cursorName}`}
        icon={<ToolIcon id={String(settings.cursor)} />}
        entries={[
          ...CURSOR_GROUP.tools.map((tool): MenuEntry => ({
            type: 'item',
            label: tool.name,
            checked: settings.cursor === tool.id,
            onSelect: () => {
              set(ctx, 'cursor', tool.id)
              onArm(null)
            },
          })),
          { type: 'separator' },
          valuesTooltipEntry(ctx),
        ]}
      />
      <span className="kc-rail-sep" />
      {RAIL_GROUPS.map(group)}
      <span className="kc-rail-spacer" />
      <RailMenu
        label={t`磁吸：${magnetName}`}
        icon={<Magnet />}
        pressed={magnet !== 'off'}
        entries={[
          ['off', t`关`],
          ['weak', t`弱：靠近才吸`],
          ['strong', t`强：一律吸到 OHLC`],
        ].map(([id, label]): MenuEntry => ({
          type: 'item',
          label,
          checked: magnet === id,
          onSelect: () => set(ctx, 'magnet', id),
        }))}
      />
      <Tooltip side="right" label={t`保持绘图模式`}>
        <button
          type="button"
          className={`kc-rail-tool${settings.keepDrawing === true ? ' is-on' : ''}`}
          aria-pressed={settings.keepDrawing === true}
          aria-label={t`保持绘图模式`}
          onClick={() => toggle(ctx, 'keepDrawing')}
        >
          <PenLine />
        </button>
      </Tooltip>
      <Tooltip side="right" label={t`锁定全部绘图`}>
        <button
          type="button"
          className={`kc-rail-tool${settings.lockDrawings === true ? ' is-on' : ''}`}
          aria-pressed={settings.lockDrawings === true}
          aria-label={t`锁定全部绘图`}
          onClick={() => toggle(ctx, 'lockDrawings')}
        >
          <Lock />
        </button>
      </Tooltip>
      <RailMenu
        label={t`隐藏`}
        icon={<Eye />}
        pressed={settings.hideDrawings === true || settings.hideIndicators === true}
        entries={hideEntries(ctx)}
      />
      {/* 同步绘图（照 TradingView 绘图栏 Sync drawings 的三项，#694）：跟着工作区，同一布局的图一起变 */}
      <RailMenu
        label={t`同步绘图：${t(DRAWING_SYNC_LABELS[ctx.drawingSync])}`}
        icon={<Link />}
        pressed={ctx.drawingSync !== 'off'}
        entries={(['off', 'layout', 'global'] as const).map((mode): MenuEntry => ({
          type: 'item',
          label: t(DRAWING_SYNC_LABELS[mode]),
          checked: ctx.drawingSync === mode,
          onSelect: () => ctx.dispatch({ type: 'drawingSync', mode }),
        }))}
      />
      <RailMenu
        label={t`清除`}
        icon={<Trash2 />}
        entries={[
          {
            type: 'item',
            label: t`删除全部绘图`,
            hint: settings.lockDrawings === true ? t`已锁定` : String(drawings.length),
            disabled: removable === 0 || settings.lockDrawings === true,
            onSelect: () => removeAllDrawings(ctx.instance.id),
          },
          {
            type: 'item',
            label: t`删除全部指标`,
            hint: String(layers),
            disabled: layers === 0,
            onSelect: () => ctx.dispatch({ type: 'clearLayers' }),
          },
          // 做法见 removeDrawingsAndIndicators：只删指标，比较的品种留着；能不能点也按指标数算。
          {
            type: 'item',
            label: t`删除全部绘图和指标`,
            disabled: (removable === 0 || settings.lockDrawings === true) && indicatorLayers(ctx).length === 0,
            onSelect: () => removeDrawingsAndIndicators(ctx),
          },
        ]}
      />
      <Tooltip side="right" label={t`收藏条（在工具菜单里点星收藏）`}>
        <button
          type="button"
          className={`kc-rail-tool${settings.showFavoritesStrip === true ? ' is-on' : ''}`}
          aria-pressed={settings.showFavoritesStrip === true}
          aria-label={t`收藏条`}
          onClick={() => toggle(ctx, 'showFavoritesStrip')}
        >
          <Star />
        </button>
      </Tooltip>
      <Tooltip side="right" label={t`收起绘图栏`}>
        <button
          type="button"
          className="kc-rail-tool"
          aria-label={t`收起绘图栏`}
          onClick={() => set(ctx, 'railCollapsed', true)}
        >
          <ChevronLeft />
        </button>
      </Tooltip>
    </nav>
  )
}

/**
 * 图例品种：标题（代码、描述或两者，设置 › 状态栏）+ 交易所 logo（照 OpenMarket csb__venue，悬停显示交易所，点开品种搜索；
 * 状态栏里能关）+ 品种笔记的按钮（#703：写了笔记的一直显示，悬停是全文；没写的悬停图例才出来，不占图例的地方）。
 */
function LegendSymbol({ ctx, instrument }: { ctx: PanelContext; instrument: Instrument | null }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const symbol = ctx.instance.symbol
  const note = useSelector(host.store, (state) => (symbol ? state.prefs.symbolNotes[symbol] : undefined))
  if (!symbol)
    return (
      <b>
        <Trans>未选品种</Trans>
      </b>
    )
  const ref = parseSymbolRef(symbol)
  const items = legendItems(ctx.settings)
  return (
    <>
      <b title={symbolTip(symbol, instrument)}>{legendTitle(items.title, symbolCode(symbol), instrument)}</b>
      <Badges instrument={instrument} />
      {ref.venue && items.logo && (
        <button
          type="button"
          className="kc-legend-venue"
          title={translateText(ref.venue.name)}
          aria-label={t`交易所：${translateText(ref.venue.name)}，换品种`}
          onClick={() => ctx.openDialog({ type: 'instruments' })}
        >
          <VenueLogo venue={ref.venue} size={14} />
        </button>
      )}
      <button
        type="button"
        className={`kc-legend-notebtn${note === undefined ? '' : ' has-note'}`}
        title={note ?? t({ message: '写笔记', context: 'tooltip' })}
        aria-label={note === undefined ? t`写笔记` : t`笔记`}
        onClick={() => ctx.openPanelDialog('symbolNote', { symbol })}
      >
        <StickyNote />
      </button>
    </>
  )
}

/**
 * 图例里的市场状态（#700）：StatusLED 加「开盘 / 集合竞价 / 午休 / 盘后 / 休市」，放在周期后面。照 TradingView 状态行品种名后的市场状态小标
 * （2026-10-15 在 cn.tradingview.com 看到，悬停写状态；图标的具体样子与位置待核对）。状态由市场包按交易所日历与时段算（marketStatusOf），
 * 只在数据源连着、不在回放里时算；不知道（交易所没有规则、又不是 7×24）时不写。
 */
function LegendMarketStatus({ status, instrument }: { status: MarketStatus | null; instrument: Instrument | null }) {
  if (status === null || instrument === null) return null
  const name = marketStatusName(status)
  return (
    <span
      className={`kc-legend-market is-${status}`}
      title={marketStatusTitle(status, tradesRoundTheClock(instrument))}
      data-market-status={status}
    >
      <Led state={MARKET_STATUS_LED[status]} label={name} />
      {name}
    </span>
  )
}

/**
 * 延迟行情的标记（#700）：数据源随品种声明了延迟（Instrument.delaySeconds）时写「延迟 N 分钟」，没声明什么也不写。
 * 照 TradingView 状态行的延迟数据标记（「D」图标、悬停写 Data is delayed，库文档 Legend 页，按对齐表 6.89 的转述，待核对）；我们直接写字。
 * 跟市场状态不同，它不受「开市状态」开关管：看的是不是实时的数，不能藏。
 */
function LegendDelay({ instrument, live }: { instrument: Instrument | null; live: boolean }) {
  const text = live && instrument ? quoteDelayText(instrument.delaySeconds) : null
  if (text === null) return null
  return (
    <span className="kc-legend-delay" title={text}>
      {text}
    </span>
  )
}

/** 指标是否画在自己的副图（叠加的和还不能算的留在主图例里）。 */
/** 图例贴在自己副图左上角的指标。画成表格的（集群统计）副图里没有空地方，图例放在主图的图例里（照 ATAS 不在表格上写指标名）。 */
const ownPane = (layer: Layer) => {
  const def = layerDef(layer)
  return def?.overlay === false && def.table !== true
}

/** 图例行悬停出的三个按钮：设置、显示 / 隐藏、移除。 */
/** Agent 加的或改过的图层（#712）：名字后面一枚「Agent · 未核对」，人点「标为已核对」才消失（只有界面能点，Agent 的接口里没有）。 */
function LayerAgentMark({ ctx, layer }: { ctx: PanelContext; layer: Layer }) {
  const host = usePanelHost()
  if (!layer.origin || layer.verified !== false) return null
  return (
    <AgentMark
      agent={layer.origin.agent}
      at={layer.origin.at}
      what="layer"
      onVerify={() => host.verifyAgentWork(ctx.instance.id, layer.id)}
    />
  )
}

function LayerActions({ ctx, layer, settings }: { ctx: PanelContext; layer: Layer; settings: string }) {
  const { t } = useLingui()
  return (
    <span className="kc-legend-actions">
      <button
        type="button"
        className={iconButtonClass()}
        aria-label={settings}
        title={settings}
        onClick={() => ctx.openSettings(layer.id)}
      >
        <Settings2 />
      </button>
      <button
        type="button"
        className={iconButtonClass()}
        aria-label={layer.hidden ? t`显示` : t`隐藏`}
        title={layer.hidden ? t({ message: '显示', context: 'tooltip' }) : t({ message: '隐藏', context: 'tooltip' })}
        onClick={() => ctx.dispatch({ type: 'layer', id: layer.id, hidden: !layer.hidden })}
      >
        <Eye />
      </button>
      <button
        type="button"
        className={iconButtonClass()}
        aria-label={t`移除`}
        title={t({ message: '移除', context: 'tooltip' })}
        onClick={() => ctx.dispatch({ type: 'layer', id: layer.id, remove: true })}
      >
        <X />
      </button>
    </span>
  )
}

/**
 * 比较的品种在图例里一行（照 TradingView 比较品种的图例）：代码（用它的线的颜色）、交易所 logo、十字线那根的收盘价（品种自己的小数位）；
 * 接不上、没数据时写原因。悬停出设置 / 眼睛 / 移除。
 */
function CompareRow({
  ctx,
  layer,
  value,
  note,
  color,
}: {
  ctx: PanelContext
  layer: Layer
  value: { close: number | null; precision: number } | undefined
  note: string | undefined
  color: string | undefined
}) {
  const { t } = useLingui()
  const ref = parseSymbolRef(String(layer.params?.symbol ?? ''))
  let values: ReactNode = null
  if (note) values = <span className="kc-legend-note">{note}</span>
  else if (!layer.hidden) values = <span className="kc-legend-kv">{compareText(value)}</span>
  return (
    <div className={`kc-legend-row is-compare${layer.hidden ? ' is-hidden' : ''}`}>
      <b style={{ color }}>{ref.code}</b>
      <LayerAgentMark ctx={ctx} layer={layer} />
      {ref.venue && (
        <span className="kc-legend-mark" title={translateText(ref.venue.name)}>
          <VenueLogo venue={ref.venue} size={14} />
        </span>
      )}
      {values && <LegendValues>{values}</LegendValues>}
      <LayerActions ctx={ctx} layer={layer} settings={t`设置`} />
    </div>
  )
}

/** 比较品种图例上写的原因：接不上（数据源、品种）优先，再是数据源报的（出错、没数据、加载中）。 */
function compareNotes(
  resolved: ReadonlyMap<string, string>,
  statuses: ReadonlyMap<string, FeedStatus>,
): ReadonlyMap<string, string> {
  const notes = new Map(resolved)
  for (const [id, status] of statuses) {
    if (notes.has(id)) continue
    if (status.state === 'error')
      notes.set(id, status.message ? t`出错：${status.message}` : t({ message: '出错', context: '状态' }))
    else if (status.state === 'empty') notes.set(id, t`这个周期没有数据`)
    else if (status.state === 'loading') notes.set(id, t`正在加载…`)
  }
  return notes
}

/** 图例里的一个指标：名字照 TradingView（短名 + 参数），后面是各条线在十字线那根的值（用线的颜色）；悬停出设置 / 眼睛 / 移除。 */
function LayerRow({
  ctx,
  layer,
  readout,
  live,
}: {
  ctx: PanelContext
  layer: Layer
  readout: StudyReadout | undefined
  live: boolean
}) {
  const { t } = useLingui()
  const items = legendItems(ctx.settings)
  const shown = layerValues(layer, readout, live)
  const background = indicatorBackground(ctx.settings, items.indicatorBg)
  let values: ReactNode = null
  // 值关了（设置 › 状态栏）只留名字；原因（还不能算、没有主动买卖）不是值，照写。
  if (shown.kind === 'note') values = <span className="kc-legend-note">{shown.text}</span>
  else if (!items.indicatorValues) values = null
  else if (shown.kind === 'empty') values = <span className="kc-legend-kv">—</span>
  else if (shown.kind === 'values')
    values = (
      <>
        {shown.values.map((value) => (
          <span
            key={value.key}
            className="kc-legend-kv"
            style={{ color: value.color }}
            title={value.title}
            data-hover-key={value.key}
          >
            {value.text}
          </span>
        ))}
        {shown.note && <span className="kc-legend-note">{shown.note}</span>}
      </>
    )
  return (
    <div
      className={`kc-legend-row${layer.hidden ? ' is-hidden' : ''}${background ? ' has-bg' : ''}`}
      style={background ? { background } : undefined}
      data-hover-layer={layer.id}
    >
      <span title={indicatorDef(layer.ref)?.name}>
        {layerTitle(layer, { name: items.indicatorTitle, args: items.indicatorArgs })}
      </span>
      <LayerAgentMark ctx={ctx} layer={layer} />
      {values && <LegendValues>{values}</LegendValues>}
      <LayerActions ctx={ctx} layer={layer} settings={t`指标设置`} />
    </div>
  )
}

/**
 * 图例一行里随宽度收缩的那一段（开高低收涨跌量、指标各线的值）：写不下就在行尾截成省略号，后面的先没。
 * 照 TradingView：窄图上图例保持单行，「Wrap Text」才把它展开成多行（2026-10-14 读自其博客「The New Chart Legend Redesign」，
 * 窄图上具体怎么截「待核对」）。鼠标悬停时，被截掉了就用浏览器的提示给出全文。
 */
function LegendValues({ children }: { children: ReactNode }) {
  return (
    <span
      className="kc-legend-vals"
      onMouseEnter={(event) => {
        const box = event.currentTarget
        box.title = box.scrollWidth > box.clientWidth ? (box.textContent ?? '') : ''
      }}
    >
      {children}
    </span>
  )
}

/** 「开高低收读数颜色」设置：给了颜色就把它放进 --legend-ohlc（panel 样式里读数的字色读它），没给用主题的正文色。 */
const ohlcInk = (value: unknown): CSSProperties =>
  typeof value === 'string' && value.trim() ? ({ '--legend-ohlc': value } as CSSProperties) : {}

/** 图例的位置与可用宽度：左边让开左价格轴，右边让开右价格轴（--legend-inset 是两列价格轴的宽，panel.css 里从最大宽度里扣）。 */
const legendStyle = (left: number, right: number): CSSProperties => ({
  ...(left ? { left: `calc(var(--space-2) + ${left}px)` } : {}),
  ...(left + right ? ({ '--legend-inset': `${left + right}px` } as CSSProperties) : {}),
})

/**
 * 主图例照 OpenMarket：品种行（代码 · 周期 · OHLC · 涨跌 · 量）+ 比较的品种各一行 + 主图上的每个指标一行。没有数据一律「—」。
 * left、right：左右价格轴各占多宽（有左价格轴时图例跟着往右挪，右边不伸进价格轴，写不下的值在行尾截掉）。folded：主图被别的窗格最大化收成了细条，只留品种行。
 */
function Legend({
  ctx,
  instrument,
  values,
  live,
  left,
  right,
  folded,
  compares,
  paneIds,
  marketStatus,
  rootRef,
}: {
  ctx: PanelContext
  instrument: Instrument | null
  values: LegendValues | null
  live: boolean
  /** 品种现在的市场状态（数据源连着、不在回放里时按交易所时段算；不知道是 null）：开市状态开着才写。 */
  marketStatus: MarketStatus | null
  left: number
  right: number
  folded: boolean
  compares: { colors: ReadonlyMap<string, string>; notes: ReadonlyMap<string, string> }
  /** 图上现有的窗格 id：比较品种放进了新面板的，图例贴在那个面板左上角，不在这里写。 */
  paneIds: ReadonlySet<string>
  /** 图例根节点：主体量它占的矩形告诉引擎（见 legend-box.ts）。 */
  rootRef: (element: HTMLDivElement | null) => void
}) {
  const { t } = useLingui()
  const { instance, settings } = ctx
  const bar = barReadout(values)
  const items = legendItems(settings)
  const ohlc = [
    [t`开`, bar.ohlc.open],
    [t`高`, bar.ohlc.high],
    [t`低`, bar.ohlc.low],
    [t`收`, bar.ohlc.close],
  ] as const
  const readouts = new Map(values?.studies.map((item) => [item.id, item]))
  // 照 OpenMarket：开高低收用正文色，变化时逐位滚动并闪涨跌色；只有涨跌一项按涨跌着色。十字线在看历史时直接换字。
  const rolling = (value: number, text: string) => (
    <RollingText text={text} value={value} animate={values?.latest === true} />
  )
  // 涨跌：这一根比上一根（柱的涨跌），或比昨天最后一根的收盘（比昨天收盘的涨跌）；两项各自开关。
  const changes = [
    { shown: items.barChange, label: t`涨跌`, change: bar.change },
    { shown: items.dayChange, label: t`日涨跌`, change: bar.dayChange },
  ]
  return (
    <div
      className={`kc-legend${folded ? ' is-folded' : ''}`}
      ref={rootRef}
      style={{ ...legendStyle(left, right), ...ohlcInk(settings.ohlcColor) }}
    >
      <div className="kc-legend-row is-symbol">
        <LegendSymbol ctx={ctx} instrument={instrument} />
        <LegendInterval ctx={ctx} />
        {items.marketStatus && <LegendMarketStatus status={marketStatus} instrument={instrument} />}
        <LegendDelay instrument={instrument} live={live} />
        {/* 没选品种就只有「未选品种 · 5m」：没有数可读，不摆一排「开— 高— 低— 收—」（#352 评审）。 */}
        {instance.symbol !== null && (
          <LegendValues>
            {items.ohlc &&
              ohlc.map(([key, { value, text }]) => (
                <span key={key} className="kc-legend-kv is-value">
                  <i>{key}</i>
                  {value === undefined ? text : rolling(value, text)}
                </span>
              ))}
            {changes.map(
              ({ shown, label, change }) =>
                shown && (
                  <span key={label} className={`kc-legend-kv${change.tone === null ? '' : ` is-${change.tone}`}`}>
                    <i>{label}</i>
                    {change.value === null ? change.text : rolling(change.value, change.text)}
                  </span>
                ),
            )}
            {items.volume && (
              <span className="kc-legend-kv">
                <i>
                  <Trans>量</Trans>
                </i>
                {bar.volume}
              </span>
            )}
          </LegendValues>
        )}
        {/* 照 OpenMarket 的品种图例齿轮：悬停出现，点开这张图的设置（单图配色在「样式」页）。 */}
        <span className="kc-legend-actions">
          {/* 品种信息（#700）：照 TradingView 图例上品种行的「Symbol info」（悬停出的更多菜单里，位置待核对），这里跟齿轮并排放一个 i。 */}
          {instance.symbol !== null && (
            <button
              type="button"
              className={iconButtonClass()}
              aria-label={t`品种信息`}
              title={t({ message: '品种信息', context: 'tooltip' })}
              onClick={() => ctx.openPanelDialog('symbolInfo')}
            >
              <Info />
            </button>
          )}
          <button
            type="button"
            className={iconButtonClass()}
            aria-label={t`图表设置`}
            title={t({ message: '图表设置', context: 'tooltip' })}
            onClick={() => ctx.openSettings()}
          >
            <Settings2 />
          </button>
        </span>
      </div>
      {!folded && items.tradeButtons && <ChartTradeBar ctx={ctx} />}
      {!folded &&
        instance.config.layers
          .filter((layer) => isCompare(layer) && !(live && paneIds.has(layer.id)))
          .map((layer) => (
            <CompareRow
              key={layer.id}
              ctx={ctx}
              layer={layer}
              value={live ? values?.compares[layer.id] : undefined}
              note={live ? compares.notes.get(layer.id) : undefined}
              color={compares.colors.get(layer.id)}
            />
          ))}
      {!folded &&
        settings.hideIndicators !== true &&
        instance.config.layers
          // 不叠加的指标这一次没给副图输出时（#1123，引擎收起了它的窗格，paneIds 里没有它）：图例也回到主图。
          .filter((layer) => !isCompare(layer) && (!live || !ownPane(layer) || !paneIds.has(layer.id)))
          .map((layer) => (
            <LayerRow key={layer.id} ctx={ctx} layer={layer} readout={readouts.get(layer.id)} live={live} />
          ))}
      {/* 左上角的 HUD 卡排在图例下面（#589）：图例多一行它就往下让，量图例的矩形时也把它算进去。 */}
      {!folded && settings.hideIndicators !== true && <HudStack studies={values?.studies} anchor="top-left" />}
    </div>
  )
}

/** 副图图例：贴在每个副图左上角，照 TradingView。 */
function PaneLegends({
  ctx,
  panes,
  values,
  compares,
  hideIndicators,
}: {
  ctx: PanelContext
  panes: readonly PaneInfo[]
  values: LegendValues | null
  compares: { colors: ReadonlyMap<string, string>; notes: ReadonlyMap<string, string> }
  hideIndicators: boolean
}) {
  const readouts = new Map(values?.studies.map((item) => [item.id, item]))
  return panes.slice(1).map((pane) => {
    const layer = ctx.instance.config.layers.find((item) => item.id === pane.id)
    if (!layer) return null
    // 比较品种放进新面板（#153）：它的图例行贴在那个面板左上角，跟指标的副图一样。
    const row = isCompare(layer) ? (
      <CompareRow
        ctx={ctx}
        layer={layer}
        value={values?.compares[layer.id]}
        note={compares.notes.get(layer.id)}
        color={compares.colors.get(layer.id)}
      />
    ) : ownPane(layer) && !hideIndicators ? (
      <LayerRow ctx={ctx} layer={layer} readout={readouts.get(layer.id)} live />
    ) : null
    return (
      row && (
        <div
          key={pane.id}
          className={`kc-legend is-pane${pane.collapsed ? ' is-folded' : ''}`}
          style={{ top: pane.top + 4, ...legendStyle(pane.left, pane.right) }}
        >
          {row}
        </div>
      )
    )
  })
}

/** 建告警（#40）：右键时在指针所在的价，Alt+A 在现价（最新一根的收盘价，照 TradingView）。 */
const addAlert = (ctx: PanelContext, price?: number | null) =>
  ctx.instance.symbol &&
  ctx.openDialog({ type: 'alert', symbol: ctx.instance.symbol, ...(price != null ? { price } : {}) })

/** 复制价格：剪贴板拒绝时在图右上角的说明牌上写原因（go-to.ts 的说明牌），不静默失败。 */
function copyToClipboard(ctx: PanelContext, text: string) {
  void copyText(text).then((result) => {
    if (!result.ok) setViewNote(ctx.instance.id, result.message)
  })
}

/** 读数模式里这些键的意思（#474）；模式外 ←/→ 是滚动，其余不拦。 */
const READOUT_KEYS: Partial<Record<string, ReadoutMove>> = {
  'chart.scrollLeft': 'prev',
  'chart.scrollRight': 'next',
  'chart.readout.first': 'first',
  'chart.readout.last': 'last',
  'chart.readout.back10': 'back10',
  'chart.readout.forward10': 'forward10',
}

export function ChartBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const { settings, instance } = ctx
  const host = usePanelHost()
  const [armed, setArmed] = useState<Armed>(null)
  /** 图标与表情工具先挑字形：挑之前不拿工具，面板开着；挑完才拿起工具（字形随工具走）。 */
  const [glyphPick, setGlyphPick] = useState<{ tool: string; sticky: boolean } | null>(null)
  const arm = useCallback((next: Armed) => {
    if (next && GLYPH_TOOLS[next.tool] && next.glyph === undefined) {
      setArmed(null)
      setGlyphPick({ tool: next.tool, sticky: next.sticky })
      return
    }
    setGlyphPick(null)
    setArmed(next)
  }, [])
  // 面板动作 drawingTool（命令搜索 #697、window.katana）：宿主经联动通道递来要拿起的工具，跟点绘图栏一样（不常驻）。
  useEffect(
    () =>
      host.link.subscribe(instance.id, (message) => {
        if (message.type === 'drawingTool') arm(message.tool === null ? null : { tool: message.tool, sticky: false })
      }),
    [host, instance.id, arm],
  )
  /** 「改周期」小框：敲数字或逗号时打开。 */
  const typing = useIntervalInput(ctx)
  usePublishObjects(ctx)
  const [menuPrice, setMenuPrice] = useState<number | null>(null)
  /** 右键落在主图的价格轴上时是哪条（主价格轴、副价格轴），落在时间轴上是 time；都不是时 null，弹图表菜单。 */
  const [axisMenu, setAxisMenu] = useState<'primary' | 'secondary' | 'time' | null>(null)
  const [menuLoaded, setMenuLoaded] = useState(false)
  /** 右键那一刻的「问 Agent」摘要（鼠标下那根 K 线）：菜单项点下去时放进对话输入框。 */
  const [menuAsk, setMenuAsk] = useState<string | null>(null)
  /** 右键压在标记（脚本标记、序列标记）上时：它的说明与价，菜单最前面多一项「对这个条件挂告警」。 */
  const [menuMark, setMenuMark] = useState<{ tooltip: string | null; value: number } | null>(null)
  const [menuRescaled, setMenuRescaled] = useState(false)
  /** 右键落在哪个绘图上（没落在绘图上是 null）：图表菜单最前面多出画图那一节。 */
  const [menuDrawing, setMenuDrawing] = useState<string | null>(null)
  /** 右键那一刻的交易菜单（读一次台账）：买卖两项与「下单…」，和右键点在交易线上时的线菜单（不在线上是 null）。 */
  // 右键点在哪一根 K 线上，那一根上有成交的委托号（右键菜单的「追踪这笔单」，#1992）
  const [menuFills, setMenuFills] = useState<string[]>([])
  const [menuTrade, setMenuTrade] = useState<{ orders: MenuEntry[]; line: MenuEntry[] | null }>({
    orders: [],
    line: null,
  })
  /** 菜单里买卖两项与「下单…」：右键那一刻、和价格轴排好后补价时都用它。 */
  const menuTradeOrders = (price: number | null, rescaled: boolean): MenuEntry[] => [
    ...tradeOrderEntries(host, ctx, price, chartLastPrice(instance.id), rescaled),
    orderTicketEntry(host, ctx, price, rescaled),
  ]
  /**
   * 右键时价格轴还没按第一批 K 线排好（chartPriceAt 给 null，#977）：记下指针的 clientY，等价轴排好那一刻补上菜单里的价
   * （告警项、买卖项），菜单还开着就看得到。
   */
  const [menuPricePending, setMenuPricePending] = useState<number | null>(null)
  const settleMenuPrice = useEffectEvent((clientY: number) => {
    const price = chartPriceAt(instance.id, clientY)
    if (price === null) return
    setMenuPricePending(null)
    setMenuPrice(price)
    const orders = menuTradeOrders(price, rescaledNow(host, ctx))
    setMenuTrade((trade) => ({ ...trade, orders }))
  })
  useEffect(() => {
    if (menuPricePending === null) return
    const stop = liveCharts.get(instance.id)?.subscribeVisiblePriceRange(() => settleMenuPrice(menuPricePending))
    // 订阅前价轴可能已经排好了（只在范围变化时才发）：下一个微任务补一次。
    let active = true
    queueMicrotask(() => {
      if (active) settleMenuPrice(menuPricePending)
    })
    return () => {
      active = false
      stop?.()
    }
  }, [menuPricePending, instance.id])
  const resolved = useResolvedSymbol(instance.symbol, instance.id)
  const ready = resolved.state === 'ready' ? resolved : null
  const grid = ready?.instrument ?? null
  const [legendStore] = useState(createLegendStore)
  const [status, setStatus] = useState<ChartStatus | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [panes, setPanes] = useState<readonly PaneInfo[]>([])
  // 读数不进 ChartBody 的状态（每笔行情都会变，#1417）：进 legendStore，按帧合并，只有显示读数的组件订阅它。
  // 读数模式拿十字线那一根的读数用 legendStore.seen()：十字线事件是同步发的，seen 同步写。
  const onLegend = legendStore.push
  // 工具条上的最新价读最后收盘价：跟着屏幕上显示的读数走，图卸掉时清掉。
  useEffect(() => {
    const unbind = legendStore.bind((values) => noteLastClose(instance.id, values))
    return () => {
      unbind()
      noteLastClose(instance.id, null)
    }
  }, [legendStore, instance.id])
  const onStatus = useCallback((next: ChartStatus) => setStatus(next), [])
  const onPanes = useCallback((next: readonly PaneInfo[]) => setPanes(next), [])
  const [legendRoot, setLegendRoot] = useState<HTMLDivElement | null>(null)
  // 绘图工具提示在右上角：HUD 卡排到它下面（use-hud-inset.ts）。
  const [armedNote, setArmedNote] = useState<HTMLDivElement | null>(null)
  // 右上角的状态牌与绘图提示：HUD 卡排到它们下面，提示排到状态牌下面，主图例让开状态牌（use-hud-inset.ts）。
  const [badgesNote, setBadgesNote] = useState<HTMLDivElement | null>(null)
  useCornerClearance(badgesNote, armedNote)
  /** 绘图区：浮动数据窗与悬停卡相对它摆、在它上面听指针（ChartHover）。 */
  const [plotRoot, setPlotRoot] = useState<HTMLDivElement | null>(null)
  const layers = instance.config.layers
  const hideIndicators = settings.hideIndicators === true
  const studies = useMemo(() => (hideIndicators ? [] : studySpecs(layers)), [layers, hideIndicators])
  const scripts = useMemo(() => scriptTexts(layers), [layers])
  const timeBars = settings.barType === 'time'
  // 有持仓量、资金费率、强平指标时，数据源的柱上带衍生品数据（derivatives-feed.ts）
  const chartFeed = useDerivativesFeed(ready?.source.id ?? null, ready?.feed ?? null, hideIndicators ? [] : layers)
  const connect = useChartConnect(
    ctx,
    ready?.source.id ?? null,
    chartFeed,
    grid,
    effectiveAdjust(settings, ready?.source ?? null, layers),
  )
  const compares = useCompares(
    instance.id,
    layers,
    timeBars ? String(settings.timeframe) : 'M1',
    priceScaleSide(settings),
    // 主图的柱从逐笔建时比较的品种也不复权，跟灰掉的开关一致
    adjustBlocked(settings, layers) === null ? adjustSetting(settings) : 'none',
  )
  const [compareStatus, setCompareStatus] = useState<ReadonlyMap<string, FeedStatus>>(new Map())
  const onCompareStatus = useCallback(
    (id: string, next: FeedStatus) => setCompareStatus((current) => new Map(current).set(id, next)),
    [],
  )
  const live = connect !== null
  const plotName = instance.symbol ? parseSymbolRef(instance.symbol) : null
  const summaryId = useId()
  // 市场状态只在能确定的时候算：数据源连着（status.live）、不在回放里（回放走的是历史）；时刻用数据源的时钟（测试车道拨的时间也走它）。
  const statusClock =
    live && ready?.source.replay !== true && status?.state === 'ready' && status.live
      ? (ready?.source.now ?? null)
      : null
  const marketStatus = useMarketStatus(grid, statusClock)
  const chart = () => liveCharts.get(instance.id)
  const zone = useChartZone(ctx)
  /**
   * 「问 Agent」的摘要：十字光标下那根 K 线（读数模式里是读数指着的那根）和可见范围。十字光标不在柱上（图例跟着最新一根）是 null：什么都没指，
   * 菜单项仍写一段全是「无」的摘要，快捷键只打开对话面板。
   */
  const askSummary = (pointed: boolean): string | null => {
    const values = legendStore.seen()
    if (pointed && (values === null || values.latest)) return null
    const api = chart()
    const options = api?.options()
    const bar = values !== null && !values.latest ? values.bar : null
    return chartAskText({
      code: plotName?.code ?? null,
      timeframe: timeframeLabel(ctx),
      bar,
      intervalMs: options?.intervalMs ?? null,
      dayBars: options?.dayBars ?? false,
      precision: values?.precision ?? null,
      volumeUnit: volumeUnitOf(grid),
      visible: api?.visibleTimeRange() ?? null,
      zone,
    })
  }
  const readout = useReadoutMode(instance.id, instance.symbol, live, legendStore.seen)
  // 图例和数据窗口读同一份：比较品种的线色，和它们接不上、没数据的原因。
  const paneIds = useMemo(() => new Set(panes.map((pane) => pane.id)), [panes])
  const compareInfo = {
    colors: new Map(compares.feeds.map((feed) => [feed.id, feed.color])),
    notes: compareNotes(compares.notes, compareStatus),
  }

  // 图表获得焦点时的快捷键（键在快捷键表里，src/hotkeys）：Alt+数字切收藏周期；Alt 组合照 TradingView / OpenMarket
  // （图型与足迹内容的键照 ATAS X，见 chart-keys.ts）；表里没有的单个字母键直接打字开品种搜索，数字或逗号开「改周期」小框。
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // 图例上的周期弹层挂在 body 下（portal），它里面的键会沿 React 树冒泡到这里：不当成图上的快捷键（字母不开品种搜索，Esc 不取消绘图工具）。
    if (!event.currentTarget.contains(event.target as Node)) return
    if ((event.target as HTMLElement).closest('input,textarea,select,[contenteditable],[role="menu"]')) return
    // 小框开着、焦点还没落进输入框时到的键，接在框里的字后面（见 use-interval-input.ts）。
    if (typing.open) return typing.earlyKey(event)
    const action = matchHotkey(event, ['chart', 'panel'])
    const run = (task: () => void) => {
      event.preventDefault()
      task()
    }
    if (action === null) {
      if (event.altKey || event.ctrlKey || event.metaKey) return
      // 表没命中的单个键兜底：字母开品种搜索，数字或逗号开「改周期」小框（预填那个数字，逗号是空框；照 TradingView，6.12）。
      if (/^[a-zA-Z]$/.test(event.key))
        run(() => ctx.openDialog({ type: 'instruments', query: event.key.toUpperCase() }))
      else if (/^[0-9,]$/.test(event.key))
        run(() => typing.show(event.key === ',' ? '' : event.key, event.target as HTMLElement))
      return
    }
    const mode = chartModeOf(action)
    if (mode) return run(() => runChartModeKey(ctx, mode))
    // 快捷买卖走面板动作（跟 window.katana 同一个入口），左上角的买卖条收到后按确认门槛下单
    if (action === 'chart.trade.buy' || action === 'chart.trade.sell')
      return run(() => ctx.dispatch({ type: 'quickTrade', side: action === 'chart.trade.buy' ? 'buy' : 'sell' }))
    if (action.startsWith('chart.favorite.')) {
      const interval = favoriteForDigit(settings.favoriteTimeframes, action.slice(-1))
      if (interval) run(() => chooseInterval(ctx, interval))
      return
    }
    if (action.startsWith('chart.draw.')) {
      // 正式构建里藏起来的工具（#1284）键不生效：不拦，留给浏览器。
      const tool = hotkeyDrawTool(action, import.meta.env.PROD)
      if (tool) run(() => setArmed({ tool, sticky: false }))
      return
    }
    // 这些键只在图连着数据时有用；没连着不拦，留给浏览器。
    const needsLive = (task: () => void) => {
      if (live) run(task)
    }
    // 读数模式（#474）：开着时 ←/→ 改成逐根移十字线，Home / End / PageUp / PageDown 才有用；模式外 PageUp / PageDown 翻一屏，Home / End 留给浏览器。
    const readoutMove = READOUT_KEYS[action]
    if (readoutMove && readout.on) return run(() => readout.move(readoutMove))
    switch (action) {
      case 'agent.ask':
        return run(() => askAgent(host, ctx.openDialog, live ? askSummary(true) : null))
      case 'chart.readout.toggle':
        // 只在绘图区自己聚焦时：绘图栏、图例上的按钮按 Enter 是点按钮。
        return (event.target as HTMLElement).classList.contains('kc-chart-plot') ? needsLive(readout.toggle) : undefined
      case 'chart.readout.back10':
        return needsLive(() => chart()?.scrollPage(-1))
      case 'chart.readout.forward10':
        return needsLive(() => chart()?.scrollPage(1))
      // 日线图上选了交易日（K16）：←/→ 挪选中的那天，同组的分时跟着换。
      case 'chart.scrollLeft':
        return needsLive(() => stepPickedDay(ctx, chart(), -1) || chart()?.scrollBars(-1))
      case 'chart.scrollRight':
        return needsLive(() => stepPickedDay(ctx, chart(), 1) || chart()?.scrollBars(1))
      case 'chart.scrollLeftFar':
        return needsLive(() => chart()?.scrollBars(-10))
      case 'chart.scrollRightFar':
        return needsLive(() => chart()?.scrollBars(10))
      case 'chart.scrollToRealtime':
        return needsLive(() => chart()?.scrollToRealtime())
      case 'chart.resetView':
        return needsLive(() => chart()?.resetView())
      case 'chart.resetTimeScale':
        return needsLive(() => chart()?.resetTimeScale())
      case 'chart.zoomIn':
        return needsLive(() => chart()?.zoom(1.25))
      case 'chart.zoomOut':
        return needsLive(() => chart()?.zoom(0.8))
      case 'chart.goToDate':
        return needsLive(() => ctx.openPanelDialog('goToDate'))
      // 回放的两个键只在回放开着时拦，没开时留给浏览器（照 TradingView，回放开着才有这两个键）。
      case 'chart.replayPlay':
        return currentReplay() ? run(togglePlay) : undefined
      case 'chart.replayStep':
        return currentReplay() ? run(stepForward) : undefined
      case 'chart.screenshot':
        return needsLive(() => saveScreenshot(ctx))
      case 'chart.priceScalePercent':
        return run(() => set(ctx, 'priceScale', settings.priceScale === 'percent' ? 'normal' : 'percent'))
      case 'chart.priceScaleLog':
        return run(() => set(ctx, 'priceScale', settings.priceScale === 'log' ? 'normal' : 'log'))
      case 'chart.invertScale':
        return run(() => toggle(ctx, 'invertScale'))
      case 'chart.addAlert':
        // 后复权时图上的收盘乘了复权因子，不拿它当告警价（对话框里自己填）
        return run(() => addAlert(ctx, rescaledNow(host, ctx) ? null : chartLastPrice(instance.id)))
      case 'chart.objects':
        return run(() => ctx.openPanelDialog('objects'))
      case 'chart.heatmapLayer':
        return run(() => toggle(ctx, 'heatmapLayer'))
      case 'chart.hideAll':
        return run(() => {
          const both = settings.hideDrawings === true && settings.hideIndicators === true
          set(ctx, 'hideDrawings', !both)
          set(ctx, 'hideIndicators', !both)
        })
      case 'chart.indicators':
        return run(() => ctx.openPanelDialog('indicators'))
      case 'chart.settings':
        return run(() => ctx.toggleSettings())
      case 'chart.cancelTool': {
        // 读数模式先退；再是绘图层（照 TradingView 的次序：落了一半的点、工具、选中）；没有图时只放下工具。
        if (readout.on) return run(() => readout.exit())
        const layer = drawingLayers.get(instance.id)
        if (layer?.cancel()) {
          selectionChanged(instance.id)
          return event.preventDefault()
        }
        // 再是「在图上看」聚焦的那一笔交易（矩形与盈亏标签条）
        if (clearFocusedTrip(instance.id)) return event.preventDefault()
        if (armed) run(() => setArmed(null))
        return
      }
      case 'chart.deleteDrawing':
        if (drawingLayers.get(instance.id)?.removeSelected()) event.preventDefault()
        return
      // 复制、粘贴、克隆：有可复制的、可粘贴的才拦；没有就留给浏览器（复制文字、加书签）。
      case 'chart.copyDrawing':
        if (copySelected(instance.id)) event.preventDefault()
        return
      case 'chart.pasteDrawing':
        if (pasteClipboard(instance.id)) event.preventDefault()
        return
      case 'chart.cloneDrawing':
        if (cloneDrawings(instance.id)) event.preventDefault()
        return
      // 撤销、重做：有可撤的才拦，没有就留给浏览器
      case 'chart.undo':
        if (ctx.history.undo) run(() => ctx.dispatch({ type: 'undo' }))
        return
      // 图上交易的热键（#1732 F8）：这张图在回放交易里才拦；不在时这几个字母照旧开品种搜索（同上面表没命中的兜底）
      case 'chart.trade.close':
      case 'chart.trade.reverse':
      case 'chart.trade.cancelAll':
      case 'chart.trade.cancelLimits':
      case 'chart.trade.cancelStops': {
        const scope = tradeScopeNow(host, ctx)
        if (!scope) {
          if (/^[a-zA-Z]$/.test(event.key) && !event.altKey && !event.ctrlKey && !event.metaKey)
            run(() => ctx.openDialog({ type: 'instruments', query: event.key.toUpperCase() }))
          return
        }
        return run(() => {
          if (action === 'chart.trade.close') return requestPositionAction(host, ctx, scope, 'close')
          if (action === 'chart.trade.reverse') return requestPositionAction(host, ctx, scope, 'reverse')
          const kind =
            action === 'chart.trade.cancelLimits' ? 'limit' : action === 'chart.trade.cancelStops' ? 'stop' : undefined
          void noteResult(
            instance.id,
            host.execution.cancelAll(scope.accountId, scope.instrument, kind ? { kind } : {}),
          )
        })
      }
      case 'chart.redo':
        if (ctx.history.redo) run(() => ctx.dispatch({ type: 'redo' }))
        return
    }
  }

  const clickedDrawing = (() => {
    const clicked = menuDrawing === null ? undefined : liveDrawings(instance.id).find((d) => d.id === menuDrawing)
    return clicked ? { clicked, selected: selectedDrawings(instance.id) } : undefined
  })()
  const armedTool = armed ? ALL_DRAWING_TOOLS.find((tool) => tool.id === armed.tool) : undefined
  const armedName = armedTool?.name ?? null
  const armedDrawing = useMemo(
    () => (armed && armedTool?.kind ? { kind: armedTool.kind, sticky: armed.sticky, glyph: armed.glyph } : null),
    [armed, armedTool],
  )
  const toolDone = useCallback(() => setArmed(null), [])
  const chromeRef = useSmallChart(ctx.instance.id, settings.chrome !== 'full' && settings.chrome !== 'bare')
  return (
    <>
      <div
        ref={chromeRef}
        className={`kc-chart${settings.showDataWindow === true ? ' has-data-window' : ''}`}
        data-chrome={settings.chrome === 'full' || settings.chrome === 'bare' ? settings.chrome : 'auto'}
        onKeyDown={onKeyDown}
      >
        {settings.showDrawingRail === true && <DrawingRail ctx={ctx} armed={armed} onArm={arm} />}
        <div className={`kc-chart-main${live ? ' is-live' : ''}`}>
          <ContextMenu>
            <ContextMenuTrigger asChild>
              <div
                ref={setPlotRoot}
                tabIndex={0}
                role="group"
                aria-label={plotName ? t`${plotName.code} 图表` : t`图表`}
                aria-describedby={summaryId}
                onBlur={(event: FocusEvent<HTMLDivElement>) => {
                  // 焦点离开绘图区（Tab 走了、点了别处）就退出读数模式：十字线不留在没人读的图上。
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) readout.exit(false)
                }}

                className="kc-chart-plot"
                data-cursor={String(settings.cursor)}
                onContextMenu={(event) => {
                  setMenuPrice(live ? chartPriceAt(instance.id, event.clientY) : null)
                  // 价格轴、时间轴上右键有自己的菜单（照 TradingView）；指标副图的价格轴没有自己的设置，仍弹图表菜单。
                  const region = live ? chartRegionAt(instance.id, event.clientX, event.clientY) : null
                  setAxisMenu(
                    region?.kind === 'time'
                      ? 'time'
                      : region?.kind === 'price' && region.pane === 'main'
                        ? region.secondary
                          ? 'secondary'
                          : 'primary'
                        : null,
                  )
                  setMenuLoaded(live && chartBarCount(instance.id) > 0)
                  setMenuAsk(live ? askSummary(false) : null)
                  setMenuMark(live ? chartMarkAt(instance.id, event.clientX, event.clientY) : null)
                  // 右键点在绘图上：没选中它就先选中它（点在选中的一个上则整个选中一起动）。
                  const hit = live ? chartHitAt(instance.id, event.clientX, event.clientY) : null
                  const drawingId =
                    hit?.startsWith(DRAWING_HIT) && hit !== `${DRAWING_HIT}place` ? hit.slice(DRAWING_HIT.length) : null
                  if (drawingId !== null && !drawingLayers.get(instance.id)?.selection().includes(drawingId)) {
                    drawingLayers.get(instance.id)?.select(drawingId)
                    selectionChanged(instance.id)
                  }
                  setMenuDrawing(drawingId)
                  const price = live ? chartPriceAt(instance.id, event.clientY) : null
                  setMenuPricePending(live && price === null && chartPricePending(instance.id) ? event.clientY : null)
                  const rescaled = rescaledNow(host, ctx)
                  setMenuRescaled(rescaled)
                  setMenuFills(
                    live ? fillOrdersAt(host, instance.symbol, chartBarSpanAt(instance.id, event.clientX)) : [],
                  )
                  setMenuTrade({
                    orders: menuTradeOrders(price, rescaled),
                    line: live
                      ? tradeLineEntries(host, ctx, chartHitAt(instance.id, event.clientX, event.clientY))
                      : null,
                  })
                }}
              >
                <ChartSummary
                  id={summaryId}
                  store={legendStore}
                  code={plotName?.code ?? null}
                  timeframe={timeframeLabel(ctx)}
                  live={live}
                />
                {/* 读数模式的读出（#474）：只在用户按键后写；每秒变的行情摘要不放在这里（那个走 aria-describedby）。 */}
                <span className="kc-visually-hidden" role="status">
                  {readout.text}
                </span>
                {live && grid && (
                  <LiveChart
                    key={`${instance.symbol}:${attempt}`}
                    ctx={ctx}
                    connect={connect}
                    symbol={instance.symbol!}
                    grid={grid}
                    replay={ready?.source.replay ?? false}
                    studies={studies}
                    compares={compares.feeds}
                    legend={legendRoot}
                    legendShift={panes[0]?.left ?? 0}
                    onLegend={onLegend}
                    onStatus={onStatus}
                    onCompareStatus={onCompareStatus}
                    onPanes={onPanes}
                    armed={armedDrawing}
                    onToolDone={toolDone}
                  />
                )}
                <LegendFeed store={legendStore} live={live} scripts={scripts}>
                  {(values) => (
                    <>
                      <Legend
                        ctx={ctx}
                        instrument={grid}
                        values={values}
                        live={live}
                        left={panes[0]?.left ?? 0}
                        right={panes[0]?.right ?? 0}
                        rootRef={setLegendRoot}
                        folded={panes[0]?.collapsed === true}
                        compares={compareInfo}
                        paneIds={paneIds}
                        marketStatus={marketStatus}
                      />
                      {live && (
                        <PaneLegends
                          ctx={ctx}
                          panes={panes}
                          values={values}
                          compares={compareInfo}
                          hideIndicators={hideIndicators}
                        />
                      )}
                      {live && !hideIndicators && (
                        <ChartHud studies={values?.studies} pane={panes[0]} last={panes.length === 1} />
                      )}
                      <ChartHover
                        ctx={ctx}
                        plot={plotRoot}
                        values={values}
                        live={live}
                        panes={panes}
                        compares={compareInfo}
                        armed={armed !== null}
                        code={plotName ? `${plotName.code} · ${timeframeLabel(ctx)}` : null}
                      />
                    </>
                  )}
                </LegendFeed>
                <FavoritesToolbar ctx={ctx} armed={armed} onArm={arm} />
                {glyphPick && (
                  <FontIconPicker
                    initialTab={GLYPH_TOOLS[glyphPick.tool]}
                    onClose={() => setGlyphPick(null)}
                    onPick={(glyph) => arm({ tool: glyphPick.tool, sticky: glyphPick.sticky, glyph })}
                  />
                )}
                {live && <SelectedToolbar ctx={ctx} armed={armed !== null} />}
                {live && armed?.tool === 'zoom-in' && panes[0] && (
                  <ZoomBox panel={instance.id} pane={panes[0]} onDone={toolDone} />
                )}
                {resolved.state !== 'ready' ? (
                  <SymbolState
                    ctx={ctx}
                    resolved={resolved}
                    idleTag={null}
                    idle={t`选择一个品种开始看图`}
                    hint={t`也可以直接在图上打字搜索。`}
                    offline={t`图表不显示任何价格`}
                    quickConnect
                  />
                ) : status?.state === 'error' ? (
                  <PanelState
                    tag={t({ message: '出错', context: '状态' })}
                    title={timeBars ? t`行情没取到` : t`${timeframeLabel(ctx)} 没建出来`}
                    actions={
                      <>
                        <Button onClick={() => setAttempt((value) => value + 1)}>
                          <Trans>重试</Trans>
                        </Button>
                        {!timeBars && (
                          <Button onClick={() => chooseTimeframe(ctx, String(settings.timeframe))}>
                            <Trans>改回时间柱</Trans>
                          </Button>
                        )}
                      </>
                    }
                  >
                    <p>{status.message}</p>
                  </PanelState>
                ) : status?.state === 'empty' ? (
                  <PanelState title={t`这个周期没有数据`}>
                    <p>{timeBars ? t`换个周期试试。` : t`今天还没有成交；有成交了柱会接着出来。`}</p>
                  </PanelState>
                ) : null}
                {live && resolved.state === 'ready' && status?.state === 'ready' && <IntradayLimit ctx={ctx} />}
                {live && (
                  <ChartBadges ctx={ctx} status={status} nativeBars={ready?.source.nativeBars} onRoot={setBadgesNote} />
                )}
                {armedName && (
                  <div className="kc-chart-armed" role="status" ref={setArmedNote}>
                    {armedName}
                    {armed?.sticky ? t` · 常驻` : ''} ·{' '}
                    {armed?.tool === 'zoom-in'
                      ? t`按住拖一个框放大`
                      : !armedTool?.kind
                        ? t`还画不了`
                        : live
                          ? placementHint(armedTool.kind)
                          : t`有图表数据后可绘制`}{' '}
                    <Trans>· Esc 取消</Trans>
                  </div>
                )}
                {settings.showTradingPanel === true && <ChartAccountStrip ctx={ctx} />}
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent
              aria-label={axisMenu === 'time' ? t`时间轴菜单` : axisMenu ? t`价格轴菜单` : t`图表菜单`}
            >
              <MenuEntries
                entries={
                  axisMenu === 'time'
                    ? timeAxisEntries(ctx, chart())
                    : axisMenu === 'primary'
                      ? priceAxisEntries(ctx, chart())
                      : axisMenu === 'secondary'
                        ? secondaryAxisEntries(ctx)
                        : [
                            ...traceEntries(ctx, menuFills),
                            ...(menuTrade.line ??
                              contextEntries(ctx, {
                                price: menuPrice,
                                precision: chartPrecision(instance.id),
                                loaded: menuLoaded,
                                rescaled: menuRescaled,
                                trade: menuTrade.orders,
                                chart: chart() ?? null,
                                copy: (text) => copyToClipboard(ctx, text),
                                addAlert: (price) => addAlert(ctx, price),
                                ask: () => askAgent(host, ctx.openDialog, menuAsk),
                                exportData: () => exportChartData(ctx),
                                drawing: clickedDrawing,
                                mark: menuMark,
                              })),
                          ]
                }
              />
            </ContextMenuContent>
          </ContextMenu>
          {live && grid && <ReplayBar ctx={ctx} />}
          {live && grid && <RangeBar ctx={ctx} adjustable={ready?.source.adjust === true} />}
          {!live && (
            <>
              <div className="kc-chart-price-axis" aria-hidden="true" />
              <div className="kc-chart-time-axis" aria-hidden="true" />
              <div className="kc-chart-corner" aria-hidden="true" />
            </>
          )}
        </div>
        {settings.showDataWindow === true && (
          <LegendFeed store={legendStore} live={live} scripts={scripts}>
            {(values) => <DataWindow ctx={ctx} values={values} live={live} compares={compareInfo} />}
          </LegendFeed>
        )}
        <NewsRail ctx={ctx} />
      </div>
      {/* 小框放在 .kc-chart 外面：对话框里的按键不会冒泡回图上的 onKeyDown（React 事件会穿过 Portal）。 */}
      <IntervalInputDialog key={typing.session} {...typing.dialogProps} />
    </>
  )
}

/** 图右上角的状态牌：加载（非时间柱报今天建到几成）、补历史、实时断线、暂不支持的图型。 */
function ChartBadges({
  ctx,
  status,
  nativeBars,
  onRoot,
}: {
  ctx: PanelContext
  status: ChartStatus | null
  /** 这张图的数据源原生有哪些 K 线周期；没声明是 undefined。 */
  nativeBars: readonly string[] | undefined
  /** 牌子的根节点：图表拿去量，HUD 卡、绘图提示排到它下面，主图例让开它（use-hud-inset.ts）。 */
  onRoot: (element: HTMLDivElement | null) => void
}) {
  const { t } = useLingui()
  const { settings } = ctx
  const viewNote = useViewNote(ctx.instance.id)
  const intraday = useIntradayView(ctx.instance.id)
  const replaying = useFollowsReplay(ctx.instance.id)
  const zone = useChartZone(ctx)
  const chartType = settings.chartType
  const timeBars = settings.barType === 'time'
  const notes: string[] = []
  if (status?.building !== undefined) notes.push(t`正在用逐笔建今天的柱 · ${Math.floor(status.building * 100)}%`)
  else if (!status || status.state === 'loading') notes.push(t`正在加载行情…`)
  else if (status.state === 'ready' && !status.live && status.message) notes.push(status.message)
  // 图表要的周期数据源没有、由它较细的原生周期合成时，写出来（不让人把合成的柱当成交易所原生的）。
  const base = timeBars && nativeBars ? synthesisBase(String(settings.timeframe), nativeBars) : null
  if (base && status?.state === 'ready') notes.push(t`由 ${frameTag(base)} 合成`)
  if (status?.loadingHistory) notes.push(timeBars ? t`正在补更早的 K 线…` : t`正在用逐笔补更早的柱…`)
  if (status?.history) notes.push(status.history)
  if (viewNote) notes.push(viewNote)
  // 分时（K16）：纵轴的基准是哪一天的昨收、只取到几日，常驻在图头。
  if (intraday && isIntradayMode(settings)) notes.push(...intradayCaption(intraday))
  const newsNote = useNewsNote(ctx.instance.id)
  // 窄的图上新闻说明缩成图标（悬停出全文，提示出在下面：出在左边会盖住主图例），不挤主图例；宽的照常写全文（news-rail.ts 的 NEWS_NOTE_FULL_MIN）。
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  const compact = newsNoteCompact(useWidthOf(root?.parentElement ?? null))
  const attach = useCallback(
    (element: HTMLDivElement | null) => {
      setRoot(element)
      onRoot(element)
    },
    [onRoot],
  )
  if (newsNote && !compact) notes.push(newsNote)
  if (!isNativeSeries(chartType)) notes.push(t`${labelOf(CHART_TYPES, chartType)} 要逐笔成交，下一步做；先按蜡烛画`)
  const trades = tradesFor(settings, ctx.instance.config.layers)
  if (trades && timeBars && !chartRule(settings, ctx.instance.config.layers))
    notes.push(
      chartType === 'footprint'
        ? t`${trades}要逐笔，只到日线（${timeframeLabel(ctx)} 的柱跨天）；先按蜡烛画`
        : t`${trades}要逐笔，只到日线（${timeframeLabel(ctx)} 的柱跨天）；先按 K 线算`,
    )
  // 买卖量里含补推的方向时写明（设置 › 数据源 › 补推主动方向），不让人把推断当成交易所给的。
  if (settings.inferSide === true && chartRule(settings, ctx.instance.config.layers)) notes.push(t`方向含推断`)
  const newsIcon = newsNote !== null && compact
  if (notes.length === 0 && !replaying && !newsIcon) return null
  return (
    <div className="kc-chart-badges" role="status" ref={attach}>
      <ReplayStatus panelId={ctx.instance.id} zone={zone} />
      {notes.map((note) => (
        <span key={note}>{note}</span>
      ))}
      {newsIcon && (
        <Tooltip label={newsNote} side="bottom">
          <span className="kc-chart-badge-icon" tabIndex={0} aria-label={newsNote}>
            <Newspaper aria-hidden />
          </span>
        </Tooltip>
      )}
    </div>
  )
}

/** 比较的品种还接不上时图例上写的原因（照面板的空态说法）；接得上是 null。 */
function compareNote(resolved: ResolvedSymbol): string | null {
  switch (resolved.state) {
    case 'ready':
    case 'idle':
      return null
    case 'offline':
      return t`数据源没连接`
    case 'loading':
      return t`正在取品种目录…`
    case 'failed':
      return t`品种目录没取到`
    case 'unknown':
      return t`无此品种`
  }
}

/**
 * 比较的品种（#146）：图层 → 图上怎么画、接哪个数据源。
 * 时间柱跟主图同一个周期；非时间柱时用 1 分钟 K 线，引擎按时间并到主序列的柱上。
 */
function useCompares(
  panelId: string,
  layers: readonly Layer[],
  interval: string,
  side: ScaleSide,
  adjust: Adjust,
): { feeds: CompareFeed[]; notes: ReadonlyMap<string, string> } {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const views = useMemo(() => compareViews(layers, side), [layers, side])
  const directory = useDirectory(views.length > 0 ? connections : [])
  return useMemo(() => {
    const notes = new Map<string, string>()
    const feeds = views.map((view): CompareFeed => {
      const resolved = resolveSymbol(view.symbol, sourceFor(view.symbol, connections, panelId), directory)
      const note = compareNote(resolved)
      if (note) notes.set(view.id, note)
      // 比较的品种跟主图同一种复权（它的数据源支持的话），百分比坐标下才比得齐。
      return resolved.state === 'ready'
        ? {
            ...view,
            interval,
            source: resolved.source.id,
            feed: resolved.feed,
            adjust: resolved.source.adjust === true ? adjust : 'none',
          }
        : { ...view, interval, source: null, feed: null, adjust: 'none' }
    })
    return { feeds, notes }
  }, [views, connections, directory, interval, panelId, adjust])
}

/**
 * 图表怎么接数据：时间柱接数据源（attachDatafeed）；非时间柱在订单流 Worker 里从逐笔建（要知道品种的最小价位）。
 * 接不了（没选品种、没连上、品种目录还没到、数据源里没有这个品种）时是 null。
 */
function useChartConnect(
  ctx: PanelContext,
  source: string | null,
  feed: Datafeed | null,
  grid: PriceGrid | null,
  adjust: Adjust,
): ChartConnect | null {
  const flow = useFlow()
  const { settings, instance } = ctx
  const symbol = instance.symbol
  const id = instance.id
  const rule = chartRule(settings, ctx.instance.config.layers)
  // 周期只对接数据源的时间柱有用、加载天数只对从逐笔建的柱有用：改了另一边的不用重接。
  const interval = rule ? null : String(settings.timeframe)
  const ruleKey = JSON.stringify(rule)
  // Order Flow 一笔一根，只加载最近几分钟（不往前补）；别的从逐笔建的柱按加载天数。
  const since = orderFlowWindow(settings)
  const days = rule ? (since === null ? Math.max(1, Math.round(Number(settings.loadDays) || 1)) : 1) : 0
  // 价格步长（最小价位乘价位合并）只有从逐笔建的柱要：改价位合并时，接数据源 K 线的不用重接。
  const tick = rule ? priceStep(settings, grid) : null
  // 只有从逐笔建的柱用得上：接数据源 K 线时改它不用重接。
  const inferSide = rule !== null && settings.inferSide === true
  return useMemo(() => {
    if (!symbol || !feed || !source) return null
    // 区间快捷键换了周期后，新连接第一次 ready 时把等着的区间用上（go-to.ts）；接数据源的连接还能往前补历史。
    if (!rule)
      return (chart, onStatus) =>
        connectChart(id, interval!, symbol, onStatus, (report) =>
          attachDatafeed(chart, feed, { symbol, interval: interval!, adjust, onStatus: report }),
        )
    if (!flow || tick === null) return null
    const init = { source, symbol, rule, tickSize: tick, days, since, inferSide }
    const frame = settings.barType === 'time' ? String(settings.timeframe) : ''
    return (chart, onStatus) =>
      connectChart(id, frame, symbol, onStatus, (report) => ({ detach: attachTradeBars(chart, flow, init, report) }))
    // rule 每次渲染是新对象，按内容比。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, symbol, feed, source, interval, adjust, ruleKey, flow, tick, days, since, inferSide])
}
