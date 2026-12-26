// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { formatTimeOrDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { pnlTone } from './run-center-model'

/** 引擎报的一个浮盈数和它用的价的时间。null 是没有价，写明，不写成 0。 */
export function EnginePnl({ value, priceTs, now }: { value: string | null; priceTs: number | null; now: number }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  if (value === null) return <span className="kc-run-pnl">{t`没有价格`}</span>
  const tone = pnlTone(value)
  const at = priceTs === null ? null : formatTimeOrDateTime(priceTs, now, zone)
  return (
    <>
      <span className={`kc-run-pnl${tone ? ` is-${tone}` : ''}`}>{value}</span>
      {at !== null && <span className="kc-run-note-inline"> {t`价 ${at}`}</span>}
    </>
  )
}
