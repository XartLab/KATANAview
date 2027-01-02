// SPDX-License-Identifier: AGPL-3.0-only
import { ContextMenuContent } from '@katana-ui/react'
import { Trans, useLingui } from '@lingui/react/macro'
import type { ChartApi, PaneInfo } from '@katanaview/chart'
import type { DataSource } from '../../../connections/sources/source-types'
import { Button } from '../../../ui/Button'
import { askAgent } from '../../kit/ask-agent'
import type { PanelHost } from '../../kit/host'
import { PanelState } from '../../kit/PanelState'
import type { ResolvedSymbol } from '../../kit/symbol/resolve-symbol'
import { SymbolState } from '../../kit/symbol/SymbolState'
import { MenuEntries } from '../../kit/toolbar/MenuEntries'
import type { PanelContext } from '../../kit/types'
import { priceAxisEntries, secondaryAxisEntries } from '../appearance/price-scale'
import { timeAxisEntries } from '../appearance/time-axis-menu'
import { contextEntries } from '../context-menu'
import type { ChartFeedDisconnect } from '../hud/feed-state'
import { liveDrawings, selectedDrawings } from '../drawings/chart-drawings'
import { ALL_DRAWING_TOOLS, GLYPH_TOOLS } from '../drawings/drawings'
import { placementHint } from '../drawings/placement-hint'
import type { Armed } from '../drawings/drawing-rail/rail-contract'
import { FavoritesToolbar } from '../drawings/FavoritesToolbar'
import { FontIconPicker } from '../drawings/FontIconPicker'
import { SelectedToolbar } from '../drawings/SelectedToolbar'
import { IntradayLimit } from '../intraday/IntradayLimit'
import { chartPrecision, exportChartData } from '../LiveChart'
import { chooseTimeframe, timeframeLabel } from '../shared'
import type { ChartUiController, ChartUiState } from '../state/chart-ui-store'
import { ChartAccountStrip } from '../trade/ChartAccountStrip'
import { traceEntries } from '../trade/trade-menu'
import { ZoomBox } from '../ZoomBox'
import { ChartBadges } from './ChartBadges'
import { addAlert, copyToClipboard } from './chart-connect-hooks'

export interface ChartOverlaysProps {
  readonly ctx: PanelContext
  readonly ui: ChartUiController
  readonly uiState: ChartUiState
  readonly live: boolean
  readonly timeBars: boolean
  readonly resolved: ResolvedSymbol
  readonly source: DataSource | null
  readonly disconnect?: ChartFeedDisconnect | null
  readonly panes: readonly PaneInfo[]
  readonly onArm: (next: Armed) => void
  readonly onToolDone: () => void
  readonly onBadgesRoot: (element: HTMLDivElement | null) => void
  readonly onArmedRoot: (element: HTMLDivElement | null) => void
}

export function ChartOverlays({
  ctx,
  ui,
  uiState,
  live,
  timeBars,
  resolved,
  source,
  disconnect,
  panes,
  onArm,
  onToolDone,
  onBadgesRoot,
  onArmedRoot,
}: ChartOverlaysProps) {
  const { t } = useLingui()
  const { settings, instance } = ctx
  const { armed, glyphPick, status } = uiState
  const armedTool = armed ? ALL_DRAWING_TOOLS.find((tool) => tool.id === armed.tool) : undefined
  const armedName = armedTool?.name ?? null
  return (
    <>
      <FavoritesToolbar ctx={ctx} armed={armed} onArm={onArm} />
      {glyphPick && (
        <FontIconPicker
          initialTab={GLYPH_TOOLS[glyphPick.tool]}
          onClose={() => ui.clearGlyphPick()}
          onPick={(glyph) => onArm({ tool: glyphPick.tool, sticky: glyphPick.sticky, glyph })}
        />
      )}
      {live && <SelectedToolbar ctx={ctx} armed={armed !== null} />}
      {live && armed?.tool === 'zoom-in' && panes[0] && (
        <ZoomBox panel={instance.id} pane={panes[0]} onDone={onToolDone} />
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
              <Button onClick={() => ui.bumpAttempt()}>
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
      {live && <ChartBadges ctx={ctx} status={status} source={source} disconnect={disconnect} onRoot={onBadgesRoot} />}
      {armedName && (
        <div className="kc-chart-armed" role="status" ref={onArmedRoot}>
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
    </>
  )
}

export interface ChartContextMenuBodyProps {
  readonly ctx: PanelContext
  readonly host: PanelHost
  readonly uiState: ChartUiState
  readonly chart: () => ChartApi | undefined
}

export function ChartContextMenuBody({ ctx, host, uiState, chart }: ChartContextMenuBodyProps) {
  const { t } = useLingui()
  const { instance } = ctx
  const {
    axisMenu,
    menuFills,
    menuTrade,
    menuPrice,
    menuLoaded,
    menuRescaled,
    menuAsk,
    menuDrawing,
    menuMark,
    menuAlerts,
  } = uiState
  const clickedDrawing = (() => {
    const clicked = menuDrawing === null ? undefined : liveDrawings(instance.id).find((d) => d.id === menuDrawing)
    return clicked ? { clicked, selected: selectedDrawings(instance.id) } : undefined
  })()
  return (
    <ContextMenuContent aria-label={axisMenu === 'time' ? t`时间轴菜单` : axisMenu ? t`价格轴菜单` : t`图表菜单`}>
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
                        alerts: menuAlerts,
                      })),
                  ]
        }
      />
    </ContextMenuContent>
  )
}
