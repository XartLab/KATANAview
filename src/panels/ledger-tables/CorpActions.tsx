// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { Account, Cashflow, Ledger, Trade } from '@katanaview/ledger'
import { formatMoneyAmount, formatQty } from '@katanaview/ledger'
import { useId, useMemo, useState } from 'react'
import { formatDateTime } from '../../time/format'
import { zoneOffsetLabel, type DisplayZone } from '../../time/zone'
import '../../styles/corp-actions.css'
import {
  corpEntries,
  entryStatus,
  entryTitle,
  exchangeZoneOf,
  planFacts,
  sourceText,
  taxRateText,
  type CorpEntry,
} from './corp-view'
import { instrumentCode } from './ledger-view'
import { useInstrumentPlaces, useLedgerRead } from './use-ledger'

// 公司行为（#2984，TSP P11）：一次方案一行——「10 送 3 派 5 元（税前）」、状态（已到账 / 应收 / 不享有）、登记日 · 除权日 · 到账日、
// 前后股数与成本价、红利；「不享有」的批次单独写一行。点「方案原文与来源」展开：方案原文、数据源与报表、登记日收盘与除权参考价、零碎股的处理。
// 红利税补扣、没核对上（原因原话）也各一行。仓位表（点代码旁的「除权」）、交易日志的成交页与净值页共用。
// 颜色不用涨跌色：A 股红涨与国际绿涨两套配色里意思会反过来；只有「不享有」「没核对上」用提醒色。

type CorpData = { trades: Trade[]; cashflows: Cashflow[]; accounts: Account[] }
export const readCorpData = (ledger: Ledger): CorpData => ({
  trades: ledger.queryAll({ kind: 'trades' }) as Trade[],
  cashflows: ledger.queryAll({ kind: 'cashflows' }) as Cashflow[],
  accounts: ledger.queryAll({ kind: 'accounts' }) as Account[],
})

/** 读台账里某个账户（或几个账户与品种）的公司行为行。 */
export function useCorpEntries(filter: {
  accountId?: string
  sources?: readonly { accountId: string; instrument: string }[]
}) {
  const data = useLedgerRead(readCorpData)
  const key = filter.sources?.map((source) => `${source.accountId}|${source.instrument}`).join(',') ?? ''
  return useMemo(() => {
    if (filter.sources) {
      const wanted = new Set(filter.sources.map((source) => `${source.accountId}|${source.instrument}`))
      return corpEntries(data.trades, data.cashflows).filter((entry) =>
        wanted.has(`${entry.accountId}|${entry.instrument}`),
      )
    }
    return corpEntries(data.trades, data.cashflows, { accountId: filter.accountId })
    // key 是 sources 的内容
    // oxlint-disable-next-line react/exhaustive-deps
  }, [data, filter.accountId, key])
}

export function CorpActions({
  entries,
  currency,
  zone,
  multi,
  nameOf = instrumentCode,
  heading = true,
}: {
  entries: readonly CorpEntry[]
  /** 金额的币种：一个账户给字符串，几个账户给按账户取的函数。 */
  currency: string | ((accountId: string) => string)
  zone: DisplayZone
  /** 不止一个品种：每行前面写品种。 */
  multi: boolean
  nameOf?: (instrument: string) => string
  /** 带不带「公司行为」那一行标题（对话框里不要）。 */
  heading?: boolean
}) {
  const { t } = useLingui()
  const titleId = useId()
  if (entries.length === 0) return null
  return (
    <section
      className="kc-corp"
      aria-labelledby={heading ? titleId : undefined}
      aria-label={heading ? undefined : t`公司行为`}
    >
      {heading && (
        <div className="kc-corp-bar">
          <h3 id={titleId} className="kc-corp-heading">{t`公司行为`}</h3>
          <span className="kc-nav-label">{t`除权除息、送转、红利与红利税，只追加记录、不改历史成交`}</span>
        </div>
      )}
      <ul className="kc-corp-list">
        {entries.map((entry) => (
          <CorpItem
            key={entry.id}
            entry={entry}
            currency={typeof currency === 'string' ? currency : currency(entry.accountId)}
            zone={zone}
            multi={multi}
            nameOf={nameOf}
          />
        ))}
      </ul>
    </section>
  )
}

function CorpItem({
  entry,
  currency,
  zone,
  multi,
  nameOf,
}: {
  entry: CorpEntry
  currency: string
  zone: DisplayZone
  multi: boolean
  nameOf: (instrument: string) => string
}) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const detailId = useId()
  const places = useInstrumentPlaces()(entry.instrument)
  const status = entryStatus(entry)
  const title = entryTitle(entry, currency)
  const corp = entry.corp
  const facts = entry.kind === 'plan' ? planFacts(entry, currency, places.qty, places.price) : null
  // 时刻按交易所的时区写，后面带偏移（「2026-06-16 15:05:00 UTC+8」），跟日期列（登记日、除权日）同一个时区
  const exchange = exchangeZoneOf(entry.instrument) ?? zone
  const when = (time: number) => `${formatDateTime(time, exchange)} ${zoneOffsetLabel(exchange, time)}`
  const bought = t`买入`
  const excluded = entry.excluded
    .map((item) => `${when(item.time)} ${bought} ${formatQty(item.qty, places.qty)}`)
    .join(t`；`)
  return (
    <li className="kc-corp-item" aria-label={`${multi ? `${nameOf(entry.instrument)} ` : ''}${title}`}>
      <div className="kc-corp-head">
        {multi && <span className="kc-corp-sym">{nameOf(entry.instrument)}</span>}
        <span className="kc-corp-name">{title}</span>
        <span className={`kc-corp-status is-${status.tone}`}>{status.text}</span>
        <button
          type="button"
          className="kc-corp-more"
          aria-expanded={open}
          aria-controls={detailId}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? t`收起` : entry.kind === 'plan' ? t`方案原文与来源` : t`明细与来源`}
        </button>
      </div>
      {facts && (
        <dl className="kc-corp-facts">
          <div>
            <dt>{t`登记日`}</dt>
            <dd>{facts.recordDate}</dd>
          </div>
          <div>
            <dt>{t`除权日`}</dt>
            <dd>{facts.exDate}</dd>
          </div>
          <div>
            <dt>{t`到账日`}</dt>
            <dd>{facts.payDate}</dd>
          </div>
          <div>
            <dt>{t`享有股数`}</dt>
            <dd>{facts.qty}</dd>
          </div>
          <div>
            <dt>{t`成本价`}</dt>
            <dd>{facts.cost}</dd>
          </div>
          <div>
            <dt>{t`红利（税前）`}</dt>
            <dd>{facts.cash}</dd>
          </div>
        </dl>
      )}
      {entry.kind === 'unchecked' && (
        <p className="kc-corp-line">{t`${when(entry.time)} 没取到方案，这一天的送转与红利没有记：${corp.reason ?? ''}`}</p>
      )}
      {entry.kind === 'tax' && (
        <p className="kc-corp-line">{t`${when(entry.time)} 盘后补扣：卖出的批次带着的红利按持有期计税，到账时没有扣`}</p>
      )}
      {entry.excluded.length > 0 && <p className="kc-corp-excluded">{t`不享有：${excluded}（股权登记日之后买入）`}</p>}
      {open && (
        <div id={detailId} className="kc-corp-detail">
          {entry.kind === 'plan' && (
            <>
              <p>
                <span className="kc-corp-k">{t`方案原文`}</span>
                {corp.plan ?? (corp.ratio !== null ? t`数据源只给复权因子，没有方案原文` : t`数据源没给方案原文`)}
              </p>
              <p>
                <span className="kc-corp-k">{t`登记日收盘 → 除权参考价`}</span>
                {facts?.ref}
              </p>
              <p className="kc-corp-note">
                {corp.ratio !== null
                  ? t`数据源只给合起来的复权比例，分不出拆分与派现：份额按比例折算，零碎份额舍去`
                  : t`送转按每 10 股的数折算，零碎股舍去；数据源的「送转」把送股与转增合在一起。红利到账时不扣税，卖出时按持有期补扣`}
              </p>
            </>
          )}
          {entry.kind === 'tax' &&
            corp.tax?.lines.map((line, index) => (
              <p key={index}>
                {t`${when(line.openTime)} 买入的 ${formatQty(line.qty, places.qty)} 股，红利 ${formatMoneyAmount(line.income, currency)}，${taxRateText(line.rate)}，税 ${formatMoneyAmount(line.tax, currency)}`}
              </p>
            ))}
          <p>
            <span className="kc-corp-k">{t`来源`}</span>
            {sourceText(corp)}
          </p>
        </div>
      )}
    </li>
  )
}
