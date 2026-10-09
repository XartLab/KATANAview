import { CalendarDays } from 'lucide-react'
import type { PanelContext } from '../kit/types'
import { RANGE_PRESETS, type RangeId } from './go-to-date'
import { showPreset } from './go-to'
import { labelOf, TIMEFRAMES } from './shared'

// 图下方的区间快捷键条，照 TradingView 图下方的那一排（1D 5D 1M 3M 6M YTD 1Y 5Y All + Go to）：
// 点一个，可见范围与周期一起变（区间 → 周期的对应表在 go-to-date.ts）。「转到」打开转到日期的对话框（Alt+G）。

const NAMES: Record<RangeId, string> = {
  '1D': '最近 1 天',
  '5D': '最近 5 天',
  '1M': '最近 1 个月',
  '3M': '最近 3 个月',
  '6M': '最近 6 个月',
  YTD: '今年以来',
  '1Y': '最近 1 年',
  '5Y': '最近 5 年',
  All: '全部历史',
}

export function RangeBar({ ctx }: { ctx: PanelContext }) {
  // Order Flow 一笔一根、只看最近几分钟，没有周期可换；这时只留「转到」。
  const fixed = ctx.settings.chartType === 'orderFlow'
  return (
    <div className="kc-range-bar" role="toolbar" aria-label="区间">
      {RANGE_PRESETS.map((preset) => (
        <button
          type="button"
          key={preset.id}
          className="kc-range-btn"
          title={
            fixed
              ? 'Order Flow 一笔一根，没有周期可换'
              : `${NAMES[preset.id]}，${labelOf(TIMEFRAMES, preset.timeframe)}周期`
          }
          disabled={fixed}
          onClick={() => showPreset(ctx, preset)}
        >
          {preset.id}
        </button>
      ))}
      <span className="kc-range-sep" aria-hidden="true" />
      <button
        type="button"
        className="kc-range-btn"
        title="转到日期 Alt+G"
        onClick={() => ctx.openPanelDialog('goToDate')}
      >
        <CalendarDays />
        转到
      </button>
    </div>
  )
}
