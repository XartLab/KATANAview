'use client'

/**
 * TradingView Company Profile（官方 Web Component widget，CERE-357）。
 *
 * PanelType: 'tvcompany'
 * PANEL_META 建议: tvcompany: { label: 'TV 公司概况', icon: 'business', w: 4, h: 8, minW: 3, minH: 5 }
 * COMMAND_PANELS 建议: TVCO: 'tvcompany'
 * 分类: 外部参考（TradingView 官方 widget）
 * 数据来源: TradingView 官方 Web Component widget（外部三方数据）。该 widget 官方配置向导没有
 *   iframe 兜底形态（见 lib/tradingview-widgets/widget-catalog.ts 顶部验证说明），因此本面板
 *   只有 Web Component 一种加载路径，无 iframe 兜底可切换。
 * （集成者据此在 panel-registry.tsx 接线）
 */

import { useMemo } from 'react'
import { type Quote } from '@/lib/market-data'
import { mapQuoteToTvSymbol } from '@/lib/tradingview-widgets/symbol-map'
import { useTvColorTheme } from '@/lib/tradingview-widgets/theme'
import { buildCompanyProfileAttrs, webComponentScriptSrc, webComponentTagName } from '@/lib/tradingview-widgets/widget-catalog'
import { TvWebComponentWidget } from '../tradingview-widgets'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'
import { TvUnsupportedSymbol } from './tv-shared'

export function TvCompanyProfilePanel({ quote, onClose }: { quote: Quote; onClose?: () => void }) {
  const theme = useTvColorTheme()
  const mapping = useMemo(() => mapQuoteToTvSymbol(quote), [quote.symbol, quote.market])

  return (
    <PanelShell
      icon="business"
      title={`TV 公司概况 · ${quote.symbol}`}
      hint={quote.name}
      status="TradingView · 外部"
      onClose={onClose}
    >
      {mapping ? (
        <TvWebComponentWidget
          tagName={webComponentTagName('company-profile')}
          scriptSrc={webComponentScriptSrc('company-profile')}
          attrs={buildCompanyProfileAttrs({ symbol: mapping.tvSymbol, theme })}
          height={280}
          label="公司概况"
        />
      ) : (
        <TvUnsupportedSymbol quote={quote} />
      )}
    </PanelShell>
  )
}

export const TV_COMPANY_PROFILE_SPEC: PanelSpec<'tvcompany'> = {
  type: 'tvcompany',
  component: TvCompanyProfilePanel,
  meta: {
    label: 'TV 公司概况',
    icon: 'business',
    w: 4,
    h: 8,
    minW: 3,
    minH: 5,
    lane: { tier: 'SLOW', transport: 'local', mode: 'LIVE' },
  },
  commands: ['TVCO'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
