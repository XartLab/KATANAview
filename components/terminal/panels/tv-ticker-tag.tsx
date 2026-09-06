'use client'

/**
 * TradingView Ticker Tag（官方 Web Component widget，CERE-357）。
 *
 * PanelType: 'tvtickertag'
 * PANEL_META 建议: tvtickertag: { label: 'TV 标签', icon: 'sell', w: 3, h: 3, minW: 2, minH: 2 }
 * COMMAND_PANELS 建议: TVTAG: 'tvtickertag'
 * 分类: 外部参考（TradingView 官方 widget）
 * 数据来源: TradingView 官方 Web Component widget（紧凑 pill，悬浮展开详情图）。
 * （集成者据此在 panel-registry.tsx 接线）
 */

import { useMemo } from 'react'
import { type Quote } from '@/lib/market-data'
import { mapQuoteToTvSymbol } from '@/lib/tradingview-widgets/symbol-map'
import { useTvColorTheme } from '@/lib/tradingview-widgets/theme'
import { buildTickerTagAttrs, webComponentScriptSrc, webComponentTagName } from '@/lib/tradingview-widgets/widget-catalog'
import { TvWebComponentWidget } from '../tradingview-widgets'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'
import { TvUnsupportedSymbol } from './tv-shared'

export function TvTickerTagPanel({ quote, onClose }: { quote: Quote; onClose?: () => void }) {
  const theme = useTvColorTheme()
  const mapping = useMemo(() => mapQuoteToTvSymbol(quote), [quote.symbol, quote.market])

  return (
    <PanelShell
      icon="sell"
      title={`TV 标签 · ${quote.symbol}`}
      hint={quote.name}
      status="TradingView · 外部"
      onClose={onClose}
    >
      {mapping ? (
        <TvWebComponentWidget
          tagName={webComponentTagName('ticker-tag')}
          scriptSrc={webComponentScriptSrc('ticker-tag')}
          attrs={buildTickerTagAttrs({ symbol: mapping.tvSymbol, theme })}
          height={64}
          label="标签"
        />
      ) : (
        <TvUnsupportedSymbol quote={quote} />
      )}
    </PanelShell>
  )
}

export const TV_TICKER_TAG_SPEC: PanelSpec<'tvtickertag'> = {
  type: 'tvtickertag',
  component: TvTickerTagPanel,
  meta: {
    label: 'TV 标签',
    icon: 'sell',
    w: 3,
    h: 3,
    minW: 2,
    minH: 2,
    lane: { tier: 'SLOW', transport: 'local', mode: 'LIVE' },
  },
  commands: ['TVTAG'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
