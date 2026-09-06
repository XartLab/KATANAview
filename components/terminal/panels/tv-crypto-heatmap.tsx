'use client'

/**
 * TradingView Crypto Coins Heatmap（官方 iframe widget，CERE-357）。
 *
 * PanelType: 'tvcryptoheatmap'
 * PANEL_META 建议: tvcryptoheatmap: { label: 'TV 加密热力图', icon: 'currency_bitcoin', w: 8, h: 10, minW: 4, minH: 6 }
 * COMMAND_PANELS 建议: TVCRYPTO: 'tvcryptoheatmap'
 * 分类: 外部参考（TradingView 官方 widget）· 单例
 * 重要边界: 这是加密货币市值/涨跌幅树状图，不是订单簿流动性热力图，也不是永续合约资金费率视图。
 * （集成者据此在 panel-registry.tsx 接线）
 */

import { useTvColorTheme } from '@/lib/tradingview-widgets/theme'
import { buildCryptoHeatmapConfig, iframeScriptSrc } from '@/lib/tradingview-widgets/widget-catalog'
import { TvIframeWidget } from '../tradingview-widgets'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

export function TvCryptoHeatmapPanel({ onClose }: { onClose?: () => void }) {
  const colorTheme = useTvColorTheme()

  return (
    <PanelShell
      icon="currency_bitcoin"
      title="TV 加密热力图"
      hint="市值 / 涨跌幅，非订单簿流动性或资金费率"
      status="TradingView · 外部"
      onClose={onClose}
    >
      <TvIframeWidget
        scriptSrc={iframeScriptSrc('crypto-heatmap')}
        config={buildCryptoHeatmapConfig({ colorTheme })}
        height={520}
        label="加密热力图"
      />
    </PanelShell>
  )
}

export const TV_CRYPTO_HEATMAP_SPEC: PanelSpec<'tvcryptoheatmap'> = {
  type: 'tvcryptoheatmap',
  component: TvCryptoHeatmapPanel,
  meta: {
    label: 'TV 加密热力图',
    icon: 'currency_bitcoin',
    w: 8,
    h: 10,
    minW: 4,
    minH: 6,
    lane: { tier: 'SLOW', transport: 'local', mode: 'LIVE' },
  },
  commands: ['TVCRYPTO'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
