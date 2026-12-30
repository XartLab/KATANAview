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
        <p className="kc-run-field-help">{t`仅模拟撮合：不用等默认周期收盘。`}</p>
      </>
    )
  const usual = barHint(fallback) ?? fallback
  return (
    <div role="status">
      <p className="kc-run-note-inline is-warn">
        {interval === null
          ? t`试跑非默认（${usual}）：按 1 分钟信号下单，不可与默认比。`
          : t`试跑非默认（${usual}）：下一根收盘买首笔，之后每 ${interval} 天。`}
      </p>
      <Button type="button" size="sm" onClick={() => onChange(fallback)}>
        {t`改回默认 K 线`}
      </Button>
    </div>
  )
}
