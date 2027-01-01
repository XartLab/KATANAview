// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { frameLabel } from '@katanaview/market/frames'
import { translateText } from '../../../i18n/translate-message'
import { hotkeyText } from '../../../hotkeys/match'
import { CalendarDays } from 'lucide-react'
import { useContext, useState } from 'react'
import { createPortal } from 'react-dom'
import { TradeRangeSlot } from '../../kit/trade-range-slot'
import { Select } from '../../../ui/Select'
import type { PanelContext } from '../../kit/types'
import { intervalName, RANGE_PRESETS, type RangeId, type RangePreset } from './go-to-date'
import { showPreset } from './go-to'
import { adjustBlocked, adjustSetting, toggledAdjust } from '../appearance/adjust-mode'
import { useFactorDate, type FactorDate } from '../../kit/market/use-factor-date'
import { IntradayBar } from '../intraday/IntradayBar'
import { isIntradayMode } from '../intraday/intraday-view'

// 图下方的区间快捷键条，照 TradingView 图下方的那一排（1D 5D 1M 3M 6M YTD 1Y 5Y All + Go to）：
// 点一个，可见范围与周期一起变（区间 → 周期的对应表在 go-to-date.ts）；按钮的提示照 TradingView 悬停提示的意思写成中文（「最近 1 年，日线」）。「转到」打开转到日期的对话框（Alt+G）。
// 面板窄得放不下一排按钮时（样式里的容器查询，阈值见 symbol.css 的 .kc-range-bar），九个区间收成一个下拉：
// 触发器写最近点的区间，点开列全部；「转到」始终在。TradingView 自己的文档没写窄图里这一排怎么收
// （多图布局下它是整个布局共用一条底栏，2026-10-10 读自其博客），这里照一般的溢出收纳做法。
// 最右边的 ADJ 照 TradingView 底栏的「调整股息」开关（adj，#460）：只在数据源声明能复权时出；开着时字是强调色。
// 点它在不复权与前复权之间切（toggledAdjust）；选后复权在设置 › 来源的「复权」里。改动走 ctx.dispatch（跟设置、Agent 同一条通道）。
// 开着时 ADJ 左边写当前方式与最近一次因子的日期（「前复权 · 因子 2026-08-17」），窄得放不下时只留在 ADJ 的提示里。

const NAMES: Record<RangeId, MessageDescriptor> = {
  '1D': msg`最近 1 天`,
  '5D': msg`最近 5 天`,
  '1M': msg`最近 1 个月`,
  '3M': msg`最近 3 个月`,
  '6M': msg`最近 6 个月`,
  YTD: msg`今年以来`,
  '1Y': msg`最近 1 年`,
  '5Y': msg`最近 5 年`,
  All: msg`全部历史`,
}

const ADJUST_NAMES = {
  forward: msg({ message: '前复权', context: 'adjust' }),
  backward: msg({ message: '后复权', context: 'adjust' }),
} as const

const ADJUST_TITLES = {
  none: msg({ message: '复权：关（不复权）。点一下开前复权', context: 'tooltip' }),
  forward: msg({ message: '复权：前复权。点一下关', context: 'tooltip' }),
  backward: msg({ message: '复权：后复权。点一下关', context: 'tooltip' }),
} as const

export const rangeOptions = () =>
  RANGE_PRESETS.map((preset) => [preset.id, `${preset.id} · ${translateText(frameLabel(preset.timeframe))}`] as const)

/** adjustable：图上品种的数据源能不能给复权的 K 线；不能就没有 ADJ 开关。source：图上 K 线的数据源编号，复权标注的因子日期从它取。 */
export function TimeframeRangeBar({
  ctx,
  adjustable,
  source = null,
}: {
  ctx: PanelContext
  adjustable: boolean
  source?: string | null
}) {
  // Order Flow 一笔一根、只看最近几分钟，没有周期可换；这时只留「转到」。
  // 订阅语言：下拉的选项每次渲染现翻，换语言要重渲染。
  const { t } = useLingui()
  const fixed = ctx.settings.chartType === 'orderFlow'
  const slot = useContext(TradeRangeSlot)
  // 下拉的触发器写最近点的区间（还没点过写「区间」）；不跟着之后的缩放、换周期走。
  const [last, setLast] = useState<RangeId | null>(null)
  const pick = (preset: RangePreset) => {
    setLast(preset.id)
    showPreset(ctx, preset)
  }
  // 分时模式（K16）：换成分时自己的那一条（看几天、换交易日）。
  if (isIntradayMode(ctx.settings)) return <IntradayBar ctx={ctx} />
  const bar = (
    <div className={`kc-range-bar${adjustable ? ' has-adj' : ''}`} role="group" aria-label={t`区间`}>
      <div className="kc-range-presets">
        {RANGE_PRESETS.map((preset) => (
          <Button
            variant="ghost"
            size="sm"
            key={preset.id}
            data-range={preset.id}
            className="kc-range-btn"
            title={
              fixed
                ? t({ message: 'Order Flow 一笔一根，没有周期可换', context: 'tooltip' })
                : t({ message: `${t(NAMES[preset.id])}，${intervalName(preset.timeframe)}`, context: 'tooltip' })
            }
            disabled={fixed}
            onClick={() => pick(preset)}
          >
            {preset.id}
          </Button>
        ))}
        <span className="kc-range-sep" aria-hidden="true" />
      </div>
      {!fixed && (
        <div className="kc-range-select">
          <Select
            label={t`区间`}
            placeholder={t`区间`}
            value={last}
            options={rangeOptions()}
            onValue={(id) => {
              const preset = RANGE_PRESETS.find((item) => item.id === id)
              if (preset) pick(preset)
            }}
          />
        </div>
      )}
      <Button
        variant="ghost"
        size="sm"
        className="kc-range-btn kc-range-goto"
        title={t({ message: `转到日期 ${hotkeyText('chart.goToDate')}`, context: 'tooltip' })}
        onClick={() => ctx.openPanelDialog('goToDate')}
      >
        <CalendarDays />
        <Trans>转到</Trans>
      </Button>
      {adjustable && <AdjustToggle ctx={ctx} source={source} />}
    </div>
  )
  return slot ? createPortal(bar, slot) : bar
}

function AdjustToggle({ ctx, source }: { ctx: PanelContext; source: string | null }) {
  const { t } = useLingui()
  const adjust = adjustSetting(ctx.settings)
  // 柱从逐笔建（非时间柱、Order Flow、日内足迹、要逐笔的指标）时没有复权，灰着写原因。
  const blocked = adjustBlocked(ctx.settings, ctx.instance.config.layers)
  const on = blocked === null && adjust !== 'none'
  const factor = useFactorDate(ctx.instance.symbol, source, on ? adjust : 'none')
  // 因子日期那一截：取到了写日期，没有除权写「无除权」，取不到写「因子日期未知」。
  const factorText = (date: FactorDate): string => {
    if (date.state === 'loading') return '…'
    if (date.state === 'unknown') return t`因子日期未知`
    if (date.time === null) return t`无除权`
    const day = new Date(date.time).toISOString().slice(0, 10)
    return t`因子 ${day}`
  }
  const title = t(ADJUST_TITLES[adjust])
  const note = adjust === 'none' || !on ? null : `${t(ADJUST_NAMES[adjust])} · ${factorText(factor)}`
  return (
    <>
      {note && (
        <span className="kc-range-adj-note" data-testid="chart-adjust-note">
          {note}
        </span>
      )}
      <Button
        variant="ghost"
        size="sm"
        className="kc-range-btn kc-range-adj"
        aria-pressed={blocked === null && adjust !== 'none'}
        aria-label={t`复权`}
        title={blocked ?? (note ? t`${title}（${note}）` : title)}
        disabled={blocked !== null}
        onClick={() => ctx.dispatch({ type: 'set', key: 'adjust', value: toggledAdjust(adjust) })}
      >
        ADJ
      </Button>
    </>
  )
}
