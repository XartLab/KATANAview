'use client'

/**
 * TradingView Fundamental Data（官方 iframe widget，CERE-357）。
 *
 * PanelType: 'tvfundamental'
 * PANEL_META 建议: tvfundamental: { label: 'TV 基本面', icon: 'account_balance', w: 4, h: 10, minW: 3, minH: 7 }
 * COMMAND_PANELS 建议: TVFUND: 'tvfundamental'
 * 分类: 外部参考（TradingView 官方 widget）
 * 数据来源: TradingView 官方 iframe widget（外部三方数据），与本终端「基本面」(fundmetrics，内部合成)
 *   互为补充，不互相替代——本面板不重复实现基本面评分，只提供官方原始报表视图。
 * （集成者据此在 panel-registry.tsx 接线）
 */

import { useMemo } from 'react'
import { type Quote } from '@/lib/market-data'
import { mapQuoteToTvSymbol } from '@/lib/tradingview-widgets/symbol-map'
import { useTvColorTheme } from '@/lib/tradingview-widgets/theme'
import { buildFundamentalDataConfig, iframeScriptSrc } from '@/lib/tradingview-widgets/widget-catalog'
import { TvIframeWidget } from '../tradingview-widgets'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'
import { TvUnsupportedSymbol } from './tv-shared'

export function TvFundamentalDataPanel({ quote, onClose }: { quote: Quote; onClose?: () => void }) {
  const colorTheme = useTvColorTheme()
  const mapping = useMemo(() => mapQuoteToTvSymbol(quote), [quote.symbol, quote.market])

  return (
    <PanelShell
      icon="account_balance"
      title={`TV 基本面 · ${quote.symbol}`}
      hint={quote.name}
      status="TradingView · 外部"
      onClose={onClose}
    >
      {mapping ? (
        <TvIframeWidget
          scriptSrc={iframeScriptSrc('fundamental-data')}
          config={buildFundamentalDataConfig({ symbol: mapping.tvSymbol, colorTheme })}
          height={550}
          label="基本面数据"
        />
      ) : (
        <TvUnsupportedSymbol quote={quote} />
      )}
    </PanelShell>
  )
}

export const TV_FUNDAMENTAL_DATA_SPEC: PanelSpec<'tvfundamental'> = {
  type: 'tvfundamental',
  component: TvFundamentalDataPanel,
  meta: {
    label: 'TV 基本面',
    icon: 'account_balance',
    w: 4,
    h: 10,
    minW: 3,
    minH: 7,
    lane: { tier: 'SLOW', transport: 'local', mode: 'LIVE' },
  },
  commands: ['TVFUND'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
