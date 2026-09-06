'use client'

/**
 * TradingView Market Overview（官方 iframe widget，CERE-357）。
 *
 * PanelType: 'tvmarketoverview'
 * PANEL_META 建议: tvmarketoverview: { label: 'TV 市场概览', icon: 'public', w: 12, h: 10, minW: 4, minH: 6 }
 * COMMAND_PANELS 建议: TVMKT: 'tvmarketoverview'
 * 分类: 外部参考（TradingView 官方 widget）· 单例
 * 数据来源: TradingView 官方 iframe widget（全局多 tab 概览，不随品种联动），
 *   与本终端「市场概览」(marketoverview，内部合成快照) 是两条独立数据源。
 * （集成者据此在 panel-registry.tsx 接线）
 */

import { useTvColorTheme } from '@/lib/tradingview-widgets/theme'
import { buildMarketOverviewConfig, iframeScriptSrc, type MarketOverviewTab } from '@/lib/tradingview-widgets/widget-catalog'
import { TvIframeWidget } from '../tradingview-widgets'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

// 官方文档示例结构的默认三个 tab（指数/美股/外汇），品种为公开可查的 TradingView 官方符号，
// 与本终端行情连接无关，仅作外部参考视图。
const DEFAULT_TABS: MarketOverviewTab[] = [
  {
    title: '指数',
    symbols: [
      { s: 'FOREXCOM:SPXUSD', d: '标普 500' },
      { s: 'FOREXCOM:NSXUSD', d: '纳斯达克 100' },
      { s: 'FOREXCOM:DJI', d: '道琼斯工业' },
      { s: 'INDEX:HSI', d: '恒生指数' },
    ],
  },
  {
    title: '美股',
    symbols: [
      { s: 'NASDAQ:AAPL', d: '苹果' },
      { s: 'NASDAQ:NVDA', d: '英伟达' },
      { s: 'NASDAQ:MSFT', d: '微软' },
      { s: 'NYSE:JPM', d: '摩根大通' },
    ],
  },
  {
    title: '外汇',
    symbols: [
      { s: 'FX:EURUSD', d: '欧元/美元' },
      { s: 'FX:USDJPY', d: '美元/日元' },
      { s: 'FX:USDCNH', d: '美元/离岸人民币' },
    ],
  },
]

export function TvMarketOverviewPanel({ onClose }: { onClose?: () => void }) {
  const colorTheme = useTvColorTheme()

  return (
    <PanelShell icon="public" title="TV 市场概览" status="TradingView · 外部" onClose={onClose}>
      <TvIframeWidget
        scriptSrc={iframeScriptSrc('market-overview')}
        config={buildMarketOverviewConfig({ colorTheme, tabs: DEFAULT_TABS })}
        height={550}
        label="市场概览"
      />
    </PanelShell>
  )
}

export const TV_MARKET_OVERVIEW_SPEC: PanelSpec<'tvmarketoverview'> = {
  type: 'tvmarketoverview',
  component: TvMarketOverviewPanel,
  meta: {
    label: 'TV 市场概览',
    icon: 'public',
    w: 12,
    h: 10,
    minW: 4,
    minH: 6,
    lane: { tier: 'SLOW', transport: 'local', mode: 'LIVE' },
  },
  commands: ['TVMKT'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
