'use client'

/**
 * TradingView Top Stories（官方 iframe 新闻 widget，CERE-357）。
 *
 * PanelType: 'tvnews'
 * PANEL_META 建议: tvnews: { label: 'TV 焦点新闻', icon: 'newspaper', w: 4, h: 10, minW: 3, minH: 6 }
 * COMMAND_PANELS 建议: TVNEWS: 'tvnews'
 * 分类: 外部参考（TradingView 官方 widget）
 * 数据来源: TradingView 官方 iframe widget，feedMode 固定 'symbol'（按当前品种聚焦），
 *   与本终端「新闻」(news，内部合成 fixture) 是两条独立数据源，互不替代、互不混用。
 * 缺口: feedMode 在 symbol/market/all_symbols 之间切换的设置项本片未做（settings:[]），
 *   记为后续增强项，见 receipt。
 * （集成者据此在 panel-registry.tsx 接线）
 */

import { useMemo } from 'react'
import { type Quote } from '@/lib/market-data'
import { mapQuoteToTvSymbol } from '@/lib/tradingview-widgets/symbol-map'
import { useTvColorTheme } from '@/lib/tradingview-widgets/theme'
import { buildTopStoriesConfig, iframeScriptSrc } from '@/lib/tradingview-widgets/widget-catalog'
import { TvIframeWidget } from '../tradingview-widgets'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'
import { TvUnsupportedSymbol } from './tv-shared'

export function TvTopStoriesPanel({ quote, onClose }: { quote: Quote; onClose?: () => void }) {
  const colorTheme = useTvColorTheme()
  const mapping = useMemo(() => mapQuoteToTvSymbol(quote), [quote.symbol, quote.market])

  return (
    <PanelShell
      icon="newspaper"
      title={`TV 焦点新闻 · ${quote.symbol}`}
      hint={quote.name}
      status="TradingView · 外部"
      onClose={onClose}
    >
      {mapping ? (
        <TvIframeWidget
          scriptSrc={iframeScriptSrc('top-stories')}
          config={buildTopStoriesConfig({ symbol: mapping.tvSymbol, colorTheme, feedMode: 'symbol' })}
          height={550}
          label="焦点新闻"
        />
      ) : (
        <TvUnsupportedSymbol quote={quote} />
      )}
    </PanelShell>
  )
}

export const TV_TOP_STORIES_SPEC: PanelSpec<'tvnews'> = {
  type: 'tvnews',
  component: TvTopStoriesPanel,
  meta: {
    label: 'TV 焦点新闻',
    icon: 'newspaper',
    w: 4,
    h: 10,
    minW: 3,
    minH: 6,
    lane: { tier: 'SLOW', transport: 'local', mode: 'LIVE' },
  },
  commands: ['TVNEWS'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
