// SPDX-License-Identifier: AGPL-3.0-only
import { formatAmount, formatMoneyAmount, formatSignedMoney, type Dec, type NavPeriod } from '@katanaview/ledger'
import { SortableTable } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { signedPercent } from '../ledger-tables/nav-view'

// 图底下的滑条选了一段，这里写这一段的期初、期末、区间盈亏和期末那一刻的仓位（#3528，照 Talos 的 Portfolio Management › Reports：
// 右侧 Period Summary 写 Opening / Closing / Interval PnL，下面的仓位表写 As of）。算法在台账包的 navPeriod。

const tone = (value: Dec | null) => (value === null || value.isZero() ? undefined : value.gt(0) ? 'is-up' : 'is-down')

export function NavPeriodSummary({
  period,
  whole,
  onReset,
  currency,
}: {
  period: NavPeriod
  /** 没选过，看的是全部。 */
  whole: boolean
  onReset: () => void
  currency: string
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const { from, to, pnl, ratio, parts } = period
  const nav = (value: Dec | null) => (value === null ? '—' : formatMoneyAmount(value.toFixed(), currency))
  const signed = (value: Dec | null) => (value === null ? '—' : formatSignedMoney(value.toFixed(), currency))
  const cell = (label: string, text: string, value?: Dec | null, sub?: string) => (
    <div>
      <dt>{label}</dt>
      <dd className={value === undefined ? undefined : tone(value)}>
        {text}
        {sub && <span className="kc-nav-sub">{sub}</span>}
      </dd>
    </div>
  )
  return (
    <section className="kc-nav-period" aria-label={t`这一段的盈亏`}>
      <header>
        <h4>{whole ? t`全部区间` : t`选中的一段`}</h4>
        {whole ? (
          <span className="kc-nav-label">{t`拖滑条两头选一段`}</span>
        ) : (
          <Button size="sm" variant="ghost" onClick={onReset}>{t`看全部`}</Button>
        )}
      </header>
      <dl className="kc-nav-facts">
        {cell(
          t`期初 · ${from.day === null ? t`账户起点` : t`${from.day} 收盘`}`,
          nav(from.nav),
          undefined,
          formatDateTime(from.time, zone),
        )}
        {cell(t`期末 · ${to.day ?? ''} 收盘`, nav(to.nav), undefined, formatDateTime(to.time, zone))}
        {cell(
          t`区间盈亏`,
          pnl === null ? t`算不出：有一头缺收盘价` : `${signed(pnl)} ${currency}`,
          pnl,
          ratio === null ? undefined : signedPercent(ratio),
        )}
        {parts && (
          <>
            {cell(t`其中已平`, signed(parts.realized), parts.realized)}
            {cell(t`浮动变化`, signed(parts.unrealized), parts.unrealized)}
            {cell(t`手续费`, signed(parts.fees.negated()), parts.fees.negated())}
          </>
        )}
      </dl>
    </section>
  )
}

/** 期末那一刻的仓位，放在图的下面。 */
export function NavHoldings({
  period: { to, holdings },
  nameOf,
}: {
  period: NavPeriod
  nameOf: (instrument: string) => string
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const heading = t`期末的仓位`
  return (
    <section className="kc-nav-holdings" aria-label={heading}>
      <h4>
        {t`仓位`}
        <span className="kc-nav-asof">{t`截至 ${formatDateTime(to.time, zone)}（${to.day ?? ''} 收盘）`}</span>
      </h4>
      {holdings.length === 0 ? (
        <p className="kc-nav-label">{t`那一刻没有仓位`}</p>
      ) : (
        <SortableTable
          caption={heading}
          rows={holdings}
          rowKey="instrument"
          presentation={{ variant: 'compact' }}
          columns={[
            { key: 'instrument', label: t`品种`, sortable: false, render: (row) => nameOf(row.instrument) },
            {
              key: 'qty',
              label: t`数量`,
              numeric: true,
              sortable: false,
              render: (row) =>
                `${row.qty.startsWith('-') ? t`空` : t`多`} ${formatAmount(row.qty.replace('-', ''))}`,
            },
            {
              key: 'avgPrice',
              label: t`均价`,
              numeric: true,
              sortable: false,
              render: (row) => (row.avgPrice === null ? '—' : formatAmount(row.avgPrice)),
            },
            {
              key: 'close',
              label: t`收盘价`,
              numeric: true,
              sortable: false,
              render: (row) => (
                <>
                  {row.close === null ? t`没有收盘价` : formatAmount(row.close)}
                  {row.stale && <span className="kc-nav-sub">{t`前一次收盘`}</span>}
                </>
              ),
            },
            {
              key: 'unrealized',
              label: t`浮动盈亏`,
              numeric: true,
              sortable: false,
              render: (row) => {
                const open = row.unrealized
                return open === null ? (
                  '—'
                ) : (
                  <span className={open.amount.startsWith('-') ? 'is-down' : 'is-up'}>
                    {`${formatSignedMoney(open.amount, open.currency)} ${open.currency}`}
                  </span>
                )
              },
            },
          ]}
        />
      )}
    </section>
  )
}
