'use client'

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import {
  TradingTerminal,
  createGatewayBrokerFactory,
  createLocalStorageSaveLoadAdapter,
  injectReplayButton,
  DARK_OVERRIDES,
  type TvTradingDatafeed,
  type TvWidget,
} from '@katana/terminal'
import { createTvDatafeedAdapter } from '@/lib/tv-datafeed-adapter'
import { getMarketDataReadPort } from '@/lib/market-data-read-port'
import type { Quote } from '@/lib/market-data'
import { formatFeedSourceLabel, getFeedStatus, subscribeFeedStatus } from '@/lib/kd-feed'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'
import type { ExecutionGateway } from '@/lib/execution-gateway'

type PanelDatafeed = TvTradingDatafeed & {
  depthUnavailableReason?: (symbol: string) => string | undefined
}

export function TvTerminalPanel({
  quote,
  executionGateway,
  workspaceId,
  onClose,
}: {
  quote: Quote
  executionGateway: ExecutionGateway
  workspaceId?: string
  onClose?: () => void
}) {
  const gatewaySnapshot = useSyncExternalStore(
    executionGateway.subscribe,
    executionGateway.getSnapshot,
    executionGateway.getSnapshot,
  )
  // 与 source-status-bar 同一消费模式（getFeedStatus 每次返回新快照，不能作 useSyncExternalStore 的 getSnapshot）
  const [feedStatus, setFeedStatus] = useState(getFeedStatus)
  useEffect(() => subscribeFeedStatus(setFeedStatus), [])
  const datafeed = useMemo<PanelDatafeed>(
    () => createTvDatafeedAdapter(getMarketDataReadPort()) as PanelDatafeed,
    [],
  )
  const brokerFactory = useMemo(() => createGatewayBrokerFactory(executionGateway), [executionGateway])
  const [persistError, setPersistError] = useState<string | null>(null)
  // 布局持久化按工作区分命名空间；quota / 损坏 JSON 经 onError 变成面板可见状态，不静默
  const saveLoadAdapter = useMemo(
    () =>
      createLocalStorageSaveLoadAdapter('katana', {
        workspaceId,
        onError: (error) => setPersistError(error instanceof Error ? error.message : String(error)),
      }),
    [workspaceId],
  )
  const [datafeedReady, setDatafeedReady] = useState(false)
  const [vendorError, setVendorError] = useState<Error | null>(null)
  const isAShare = /^\d{6}\.(SS|SZ|BJ)$/.test(quote.symbol)
  const depthReason = datafeed.depthUnavailableReason?.(quote.symbol)

  useEffect(() => {
    let active = true
    try {
      datafeed.onReady(() => {
        if (active) setDatafeedReady(true)
      })
    } catch (error) {
      // 不在 effect 内同步 setState（react-hooks/set-state-in-effect）；错误态下一拍再落
      queueMicrotask(() => {
        if (active) setVendorError(error instanceof Error ? error : new Error(String(error)))
      })
    }
    return () => {
      active = false
    }
  }, [datafeed])

  const handleReady = useCallback((widget: TvWidget) => {
    try {
      injectReplayButton(widget)
    } catch {
      /* 私有注入面不可用时静默降级 */
    }
  }, [])
  const handleError = useCallback((error: Error) => {
    setVendorError(error)
  }, [])

  return (
    <PanelShell
      icon="monitoring"
      title={`TV 终端 · ${quote.symbol}`}
      hint="Trading Terminal"
      status={`来源：${formatFeedSourceLabel(feedStatus)}`}
      onClose={onClose}
      bodyClassName="chart-body"
    >
      <div className="kd-order-safety-block no-drag" role="note">
        <md-icon aria-hidden="true">shield_lock</md-icon>
        <span>
          Execution Gateway: {gatewaySnapshot.lock.locked ? '已锁定' : 'PAPER 已解锁'} · Broker: Gateway 只读（无账户） · TradingView 不可下单
        </span>
      </div>
      {vendorError && (
        <div className="kd-data-warning no-drag" role="alert">
          依赖未就绪：TV vendor 缺失或加载失败（{vendorError.message}），请运行 sync-tv-vendor
        </div>
      )}
      {!vendorError && !datafeedReady && (
        <div className="kd-data-warning no-drag" role="status">
          行情数据依赖未就绪：datafeed 未就绪
        </div>
      )}
      {persistError && (
        <div className="kd-data-warning no-drag" role="alert">
          布局保存失败：{persistError}
        </div>
      )}
      {depthReason && (
        <div className="kd-data-warning no-drag" role="note">
          深度：{depthReason}
        </div>
      )}
      {isAShare && !depthReason && (
        <div className="kd-data-warning no-drag" role="note">
          深度：快照（五档）
        </div>
      )}
      <div className="no-drag" style={{ flex: 1, minHeight: 0 }}>
        <TradingTerminal
          symbol={quote.symbol}
          interval="5"
          datafeed={datafeed}
          brokerFactory={brokerFactory}
          saveLoadAdapter={saveLoadAdapter}
          theme="Dark"
          customCssUrl="/tradingview-neutral.css"
          locale="zh"
          timezone="Asia/Shanghai"
          autosize
          overrides={DARK_OVERRIDES}
          widgetbar={{
            watchlist: true,
            details: true,
            datawindow: true,
            watchlist_settings: { default_symbols: [quote.symbol] },
          }}
          onReady={handleReady}
          onError={handleError}
        />
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const TV_TERMINAL_SPEC: PanelSpec<'tvterminal'> = {
  type: 'tvterminal',
  component: TvTerminalPanel,
  meta: {
    label: 'TV终端',
    icon: 'monitoring',
    w: 8,
    h: 14,
    minW: 6,
    minH: 10,
    lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' },
  },
  commands: ['TT'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
