'use client'

/**
 * TradingView Economic Calendar（官方 iframe widget，CERE-357）。
 *
 * PanelType: 'tvcalendar'
 * PANEL_META 建议: tvcalendar: { label: 'TV 财经日历', icon: 'calendar_month', w: 4, h: 12, minW: 3, minH: 8 }
 * COMMAND_PANELS 建议: TVCAL: 'tvcalendar'
 * 分类: 外部参考（TradingView 官方 widget）· 单例
 * 数据来源: TradingView 官方 iframe widget（全局事件日历，不随品种联动），
 *   与本终端「财经日历」(events，内部合成 fixture) 是两条独立数据源。
 * （集成者据此在 panel-registry.tsx 接线）
 */

import { useTvColorTheme } from '@/lib/tradingview-widgets/theme'
import { buildEconomicCalendarConfig, iframeScriptSrc } from '@/lib/tradingview-widgets/widget-catalog'
import { TvIframeWidget } from '../tradingview-widgets'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

export function TvEconomicCalendarPanel({ onClose }: { onClose?: () => void }) {
  const colorTheme = useTvColorTheme()

  return (
    <PanelShell icon="calendar_month" title="TV 财经日历" status="TradingView · 外部" onClose={onClose}>
      <TvIframeWidget
        scriptSrc={iframeScriptSrc('economic-calendar')}
        config={buildEconomicCalendarConfig({ colorTheme })}
        height={600}
        label="财经日历"
      />
    </PanelShell>
  )
}

export const TV_ECONOMIC_CALENDAR_SPEC: PanelSpec<'tvcalendar'> = {
  type: 'tvcalendar',
  component: TvEconomicCalendarPanel,
  meta: {
    label: 'TV 财经日历',
    icon: 'calendar_month',
    w: 4,
    h: 12,
    minW: 3,
    minH: 8,
    lane: { tier: 'SLOW', transport: 'local', mode: 'LIVE' },
  },
  commands: ['TVCAL'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
