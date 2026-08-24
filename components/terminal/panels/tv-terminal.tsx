'use client'

import { useCallback, useSyncExternalStore } from 'react'
import {
  TradingTerminal,
  createMockDatafeed,
  injectReplayButton,
  DARK_OVERRIDES,
  type TvTradingDatafeed,
  type TvWidget,
} from '@katana/terminal'
import { ALL_QUOTES, type Quote } from '@/lib/market-data'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'
import type { ExecutionGateway } from '@/lib/execution-gateway'

// 与全站 demo 行情一致：用全宇宙（含 crypto）prevClose 作为 mock 数据源的基准价，
// 终端里的价位与其余面板同一量级
const SEED_PRICES: Record<string, number> = Object.fromEntries(
  ALL_QUOTES.map((q) => [q.symbol, q.prevClose]),
)

// mock 数据源惰性单例：createMockDatafeed 内部起 setInterval，
// 只在客户端首次渲染时创建（避免 SSR 起定时器 / 面板反复挂载泄漏定时器）
let feed: TvTradingDatafeed | null = null
function getFeed(): TvTradingDatafeed {
  if (!feed) {
    feed = createMockDatafeed({ prices: SEED_PRICES, exchange: 'KATANA' })
  }
  return feed
}

export function TvTerminalPanel({
  quote,
  executionGateway,
  onClose,
}: {
  quote: Quote
  executionGateway: ExecutionGateway
  onClose?: () => void
}) {
  const gatewaySnapshot = useSyncExternalStore(
    executionGateway.subscribe,
    executionGateway.getSnapshot,
    executionGateway.getSnapshot,
  )

  // 注入 TT 打包但隐藏的 K线回放按钮；私有内部面，失败必须静默
  const handleReady = useCallback((widget: TvWidget) => {
    try {
      injectReplayButton(widget)
    } catch {
      /* 私有注入面不可用时静默降级 */
    }
  }, [])

  return (
    <PanelShell
      icon="monitoring"
      title={`TV 终端 · ${quote.symbol}`}
      hint="Trading Terminal"
      onClose={onClose}
      bodyClassName="chart-body"
    >
      <div className="kd-order-safety-block no-drag" role="note">
        <md-icon aria-hidden="true">shield_lock</md-icon>
        <span>
          Execution Gateway: {gatewaySnapshot.lock.locked ? '已锁定' : 'PAPER 已解锁'} · Broker: 未连接 · TradingView 只读
        </span>
      </div>
      <div className="no-drag" style={{ flex: 1, minHeight: 0 }}>
        <TradingTerminal
          symbol={quote.symbol}
          interval="5"
          datafeed={getFeed()}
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
            watchlist_settings: { default_symbols: Object.keys(SEED_PRICES) },
          }}
          onReady={handleReady}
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
