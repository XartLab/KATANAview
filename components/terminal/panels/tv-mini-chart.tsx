'use client'

/**
 * TradingView Mini Chart（官方 iframe widget，CERE-357）。
 *
 * PanelType: 'tvminichart'
 * PANEL_META 建议: tvminichart: { label: 'TV 迷你图', icon: 'show_chart', w: 4, h: 6, minW: 3, minH: 4 }
 * COMMAND_PANELS 建议: TVMINI: 'tvminichart'
 * 分类: 外部参考（TradingView 官方 widget）
 * 数据来源: TradingView 官方 iframe widget。
 * 缺口: 官方文档把 Mini Chart 标成 Web Component（<tv-mini-chart>），本片最初也是这样实现的，
 *   但浏览器实测该 widget 走的 tradingview-widget.com CDN 对本环境的脚本请求返回 403
 *   （浏览器侧表现为 CORS 报错），改用它经过实测确认可用的经典 iframe 版本——脚本名是历史
 *   命名 "mini-symbol-overview"，不是 "mini-chart"（见 lib/tradingview-widgets/widget-catalog.ts）。
 * （集成者据此在 panel-registry.tsx 接线）
 */

import { useMemo } from 'react'
import { type Quote } from '@/lib/market-data'
import { mapQuoteToTvSymbol } from '@/lib/tradingview-widgets/symbol-map'
import { useTvColorTheme } from '@/lib/tradingview-widgets/theme'
import { buildMiniChartConfig, iframeScriptSrc } from '@/lib/tradingview-widgets/widget-catalog'
import { TvIframeWidget } from '../tradingview-widgets'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'
import { TvUnsupportedSymbol } from './tv-shared'

export function TvMiniChartPanel({ quote, onClose }: { quote: Quote; onClose?: () => void }) {
  const colorTheme = useTvColorTheme()
  const mapping = useMemo(() => mapQuoteToTvSymbol(quote), [quote.symbol, quote.market])

  return (
    <PanelShell
      icon="show_chart"
      title={`TV 迷你图 · ${quote.symbol}`}
      hint={quote.name}
      status="TradingView · 外部"
      onClose={onClose}
    >
      {mapping ? (
        <TvIframeWidget
          scriptSrc={iframeScriptSrc('mini-chart')}
          config={buildMiniChartConfig({ symbol: mapping.tvSymbol, colorTheme })}
          height={220}
          label="迷你图"
        />
      ) : (
        <TvUnsupportedSymbol quote={quote} />
      )}
    </PanelShell>
  )
}

export const TV_MINI_CHART_SPEC: PanelSpec<'tvminichart'> = {
  type: 'tvminichart',
  component: TvMiniChartPanel,
  meta: {
    label: 'TV 迷你图',
    icon: 'show_chart',
    w: 4,
    h: 6,
    minW: 3,
    minH: 4,
    lane: { tier: 'SLOW', transport: 'local', mode: 'LIVE' },
  },
  commands: ['TVMINI'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
