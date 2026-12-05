// SPDX-License-Identifier: AGPL-3.0-only
import { Sparkline } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { filledSteps, slotOf, stepSeries } from '../step-series'

// 台阶线的大图（#2666，竞价走势）：表里每行的小台阶线点开看大的（StepsCell 的弹出层），一格一个值、缺的格断开不插值，以 0 为基准分涨跌色（色随设置的涨跌色）。
// 悬停读这一格的名字与值；格名由调用方给（竞价是 09:15 … 09:25）。画法是 KatanaUI 的 Sparkline（台阶由 step-series.ts 拆点）。

/** 值的写法：带正负号的百分数，两位小数（竞价涨幅本来就是两位）。 */
const percentText = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(2)}%`

export function StepTrailView({
  name,
  code,
  steps,
  slots,
  caption,
}: {
  name: string
  code: string | null
  steps: readonly (number | null)[]
  /** 每一格的名字（如 09:15）。 */
  slots: readonly string[]
  /** 图名（如「竞价走势」）。 */
  caption: string
}) {
  const { t } = useLingui()
  const filled = filledSteps(steps)
  const last = [...steps].reverse().find((value): value is number => value !== null) ?? null
  const missing = steps.length - filled
  const series = stepSeries(steps)
  const tone = last === null || last === 0 ? '' : last > 0 ? ' is-up' : ' is-down'
  return (
    <figure className="kc-an-trail">
      <figcaption className="kc-an-trail-head">
        <span className="kc-an-trail-name">{name}</span>
        {code && <span className="kc-an-trail-code">{code}</span>}
        <span className="kc-an-trail-caption">{caption}</span>
        {missing > 0 && (
          <span className="kc-an-trail-gap" title={t`那几分钟本机服务没存到快照，线断开、不插值`}>
            {t`缺 ${missing} 分钟`}
          </span>
        )}
        <span className={`kc-an-trail-last${tone}`}>{last === null ? '—' : percentText(last)}</span>
      </figcaption>
      {filled < 1 ? (
        <p className="kc-an-chart-empty">{t`这只票没有竞价快照`}</p>
      ) : (
        <Sparkline
          values={series.values}
          times={series.times}
          domain={series.domain}
          variant="baseline"
          baseline={0}
          interactive
          showLast
          width={640}
          height={92}
          axis={{ price: 3, time: 1, formatPrice: percentText, formatTick: (time) => slots[slotOf(time)] ?? '' }}
          format={percentText}
          formatTime={(time) => ({ date: '', time: slots[slotOf(time)] ?? '' })}
          label={t`${name} ${caption}，最后 ${last === null ? '—' : percentText(last)}`}
          className="kc-an-trail-chart"
        />
      )}
    </figure>
  )
}
