// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { formatAmount, formatMoneyAmount, type Money } from '@katanaview/ledger'
import { formatDateTime, formatTimeOrDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import type { BookOverview, UsdRate } from './book-overview'
import '../../styles/book-header.css'

const MASK = '••••'

/** 数字为什么不全、停在几点、按什么价折：有才写。 */
export function BookNotes({
  overview,
  privacy,
  brief = false,
}: {
  overview: Pick<BookOverview, 'currency' | 'accounts' | 'apart' | 'unpriced' | 'rates'>
  privacy: boolean
  /** 只写不全、停住的，不写折算价（矮面板）。 */
  brief?: boolean
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const { currency } = overview
  const why = {
    reading: t`还在读`,
    noPrice: t`有仓位没有行情`,
    noFunds: t`没记过资金`,
    notReported: t`还没报过权益`,
  }
  const list = (money: readonly Money[]) =>
    money
      .map((item) =>
        privacy ? `${MASK} ${item.currency}` : `${formatMoneyAmount(item.amount, item.currency)} ${item.currency}`,
      )
      .join(t`、`)
  const missing = overview.accounts.filter((row) => row.why !== null)
  const stopped = overview.accounts.filter((row) => row.stoppedAt !== null)
  const warnings = [
    ...stopped.map((row) => {
      const at = formatTimeOrDateTime(row.stoppedAt!, undefined, zone)
      return {
        key: `stop:${row.id}`,
        text: row.stoppedBy === 'price' ? t`${row.name} 的行情停在 ${at}` : t`${row.name} 断开了，数字停在 ${at}`,
        title: formatDateTime(row.stoppedAt!, zone),
      }
    }),
    ...missing.map((row) => ({ key: `miss:${row.id}`, text: t`缺 ${row.name}：${why[row.why!]}`, title: undefined })),
    ...(overview.apart.equity.length > 0
      ? [
          {
            key: 'apart-equity',
            text: t`另有权益 ${list(overview.apart.equity)}，没有汇率，没加进来`,
            title: undefined,
          },
        ]
      : []),
    ...(overview.apart.positions.length > 0
      ? [
          {
            key: 'apart-positions',
            text: t`另有持仓 ${list(overview.apart.positions)}，没有汇率，没加进来`,
            title: undefined,
          },
        ]
      : []),
    ...(overview.unpriced > 0
      ? [
          {
            key: 'unpriced',
            text: t`${plural(overview.unpriced, { other: '# 个持仓没有行情，没算进多空' })}`,
            title: undefined,
          },
        ]
      : []),
  ]
  const from = (rate: UsdRate) =>
    rate.from === 'spot'
      ? t`现货折算` + ' · ' + rate.ref
      : rate.from === 'okx'
        ? t`OKX 现价`
        : rate.from === 'venue'
          ? t`交易所折算`
          : rate.date
            ? t`欧洲央行 ${rate.date} 日参考价`
            : t`欧洲央行日参考价`
  const rates = brief ? [] : overview.rates
  if (warnings.length === 0 && rates.length === 0) return null
  return (
    <p className="kc-bo-notes">
      {warnings.map((row) => (
        <span key={row.key} className="is-warn" role="status" title={row.title}>
          {row.text}
        </span>
      ))}
      {rates.map(({ currency: code, rate }) => (
        <span
          key={code}
        >{t`1 ${code} = ${formatAmount(rate.usd.decimalPlaces(4).toFixed())} ${currency}（${from(rate)}）`}</span>
      ))}
    </p>
  )
}
