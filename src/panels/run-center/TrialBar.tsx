// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'
import { TRIAL_BAR } from './launch-suggestions'
import { barHint } from './run-center-model'

/** 「K 线」下面：本机模拟撮合时给一个 1 分钟试跑（#3324），换上以后写明这是试跑、能改回默认。 */
export function TrialBar({
  value,
  fallback,
  interval,
  onChange,
}: {
  value: string
  /** 策略默认的 K 线。 */
  fallback: string
  /** 定投的间隔天数；别的策略是 null。 */
  interval: string | null
  onChange: (bar: string) => void
}) {
  const { t } = useLingui()
  if (fallback === TRIAL_BAR) return null
  if (value !== TRIAL_BAR)
    return (
      <>
        <Button type="button" size="sm" onClick={() => onChange(TRIAL_BAR)}>
          {t`用 1 分钟 K 线试跑`}
        </Button>
        <p className="kc-run-field-help">{t`本机模拟撮合才有：不用等默认周期收盘就能看到下单。`}</p>
      </>
    )
  const usual = barHint(fallback) ?? fallback
  return (
    <div role="status">
      <p className="kc-run-note-inline is-warn">
        {interval === null
          ? t`试跑，不是策略默认（${usual}）：信号改按 1 分钟 K 线算，有信号才下单，结果不能跟默认周期比。`
          : t`试跑，不是策略默认（${usual}）：下一根 1 分钟 K 线收盘就买第一笔，之后仍每 ${interval} 天买一次。`}
      </p>
      <Button type="button" size="sm" onClick={() => onChange(fallback)}>
        {t`改回默认 K 线`}
      </Button>
    </div>
  )
}
