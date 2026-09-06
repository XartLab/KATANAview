'use client'

/**
 * TradingView Stock Heatmap（官方 iframe widget，CERE-357）。
 *
 * PanelType: 'tvstockheatmap'
 * PANEL_META 建议: tvstockheatmap: { label: 'TV 股票热力图', icon: 'grid_view', w: 8, h: 10, minW: 4, minH: 6 }
 * COMMAND_PANELS 建议: TVHEAT: 'tvstockheatmap'
 * 分类: 外部参考（TradingView 官方 widget）· 单例
 * 重要边界: 这是股票涨跌幅/市值树状图，不是订单簿流动性热力图——不得与本终端「流动性热力图」
 *   (liquidity/liquidation) 混淆或互相替代，两者度量的对象完全不同。
 * （集成者据此在 panel-registry.tsx 接线）
 */

import { useTvColorTheme } from '@/lib/tradingview-widgets/theme'
import { buildStockHeatmapConfig, iframeScriptSrc } from '@/lib/tradingview-widgets/widget-catalog'
import { TvIframeWidget } from '../tradingview-widgets'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

export function TvStockHeatmapPanel({ onClose }: { onClose?: () => void }) {
  const colorTheme = useTvColorTheme()

  return (
    <PanelShell
      icon="grid_view"
      title="TV 股票热力图"
      hint="市值 / 涨跌幅，非订单簿流动性"
      status="TradingView · 外部"
      onClose={onClose}
    >
      <TvIframeWidget
        scriptSrc={iframeScriptSrc('stock-heatmap')}
        config={buildStockHeatmapConfig({ colorTheme })}
        height={520}
        label="股票热力图"
      />
    </PanelShell>
  )
}

export const TV_STOCK_HEATMAP_SPEC: PanelSpec<'tvstockheatmap'> = {
  type: 'tvstockheatmap',
  component: TvStockHeatmapPanel,
  meta: {
    label: 'TV 股票热力图',
    icon: 'grid_view',
    w: 8,
    h: 10,
    minW: 4,
    minH: 6,
    lane: { tier: 'SLOW', transport: 'local', mode: 'LIVE' },
  },
  commands: ['TVHEAT'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
