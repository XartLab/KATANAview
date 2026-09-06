'use client'

/**
 * TradingView Symbol Info（品种速览，官方 iframe widget，CERE-357）。
 *
 * PanelType: 'tvsymbolinfo'
 * PANEL_META 建议: tvsymbolinfo: { label: 'TV 品种速览', icon: 'info', w: 4, h: 6, minW: 3, minH: 4 }
 * COMMAND_PANELS 建议: TVSYM: 'tvsymbolinfo'
 * 分类: 外部参考（TradingView 官方 widget）
 * 数据来源: TradingView 官方 iframe widget（外部三方数据，非本终端行情连接/回放/账户权威）。
 * （集成者据此在 panel-registry.tsx 接线）
 */

import { useMemo } from 'react'
import { type Quote } from '@/lib/market-data'
import { mapQuoteToTvSymbol } from '@/lib/tradingview-widgets/symbol-map'
import { useTvColorTheme } from '@/lib/tradingview-widgets/theme'
import { buildSymbolInfoConfig, iframeScriptSrc } from '@/lib/tradingview-widgets/widget-catalog'
import { TvIframeWidget } from '../tradingview-widgets'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'
import { TvUnsupportedSymbol } from './tv-shared'

export function TvSymbolInfoPanel({ quote, onClose }: { quote: Quote; onClose?: () => void }) {
  const colorTheme = useTvColorTheme()
  const mapping = useMemo(() => mapQuoteToTvSymbol(quote), [quote.symbol, quote.market])

  return (
    <PanelShell
      icon="info"
      title={`TV 品种速览 · ${quote.symbol}`}
      hint={quote.name}
      status="TradingView · 外部"
      onClose={onClose}
    >
      {mapping ? (
        <TvIframeWidget
          scriptSrc={iframeScriptSrc('symbol-info')}
          config={buildSymbolInfoConfig({ symbol: mapping.tvSymbol, colorTheme })}
          height={170}
          label="品种速览"
        />
      ) : (
        <TvUnsupportedSymbol quote={quote} />
      )}
    </PanelShell>
  )
}

export const TV_SYMBOL_INFO_SPEC: PanelSpec<'tvsymbolinfo'> = {
  type: 'tvsymbolinfo',
  component: TvSymbolInfoPanel,
  meta: {
    label: 'TV 品种速览',
    icon: 'info',
    w: 4,
    h: 6,
    minW: 3,
    minH: 4,
    lane: { tier: 'SLOW', transport: 'local', mode: 'LIVE' },
  },
  commands: ['TVSYM'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
