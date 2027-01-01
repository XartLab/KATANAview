// SPDX-License-Identifier: AGPL-3.0-only
import { Skeleton } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import { membersOf, type MemberKind } from '../emotion-curves-model'
import { formatValue } from '../format'
import type { TableRow } from '../table-rows'

// 「情绪走势」明细表里就地展开的一格（#2703）：那天的大面、大肉或压力高度是哪几只票（cn.emotionStocks），名字点了联动品种。
// 取回来的明细不是这一天的（还在取）写「正在取」；取不到写原因。数与票是服务端同一份算出来的，家数 = 这里的行数。

export type MembersState = {
  rows: readonly TableRow[]
  pending: boolean
  reason?: string | Problem | null
}

const fmtCount = (value: number | null) => formatValue(value, 'number', { digits: 0, signed: false }).text
const fmtRatio = (value: number | null) => formatValue(value, 'percent', { digits: 1, signed: false }).text
const fmtSigned = (value: number | null) => formatValue(value, 'percent', { digits: 2, signed: true }).text
const tone = (value: number | null) => (value === null || value === 0 ? undefined : value > 0 ? 'up' : 'down')

export function EmotionMembers({
  date,
  kind,
  total,
  members,
  onLink,
  onClose,
}: {
  date: string
  kind: MemberKind
  total: number | null
  members: MembersState
  onLink?: (symbol: string) => void
  onClose: () => void
}) {
  const { t } = useLingui()
  const rows = membersOf(members.rows, kind, date)
  const boardNames: Record<string, string> = { main: t`主板`, chinext: t`创业板`, star: t`科创板`, bse: t`北交所` }
  const title =
    kind === 'bigLoss'
      ? t`${date} 大面：最高到收盘回撤 ≥ 该板涨跌幅`
      : kind === 'bigGain'
        ? t`${date} 大肉：最低到收盘反弹 ≥ 该板涨跌幅`
        : t`${date} 压力高度 ${fmtCount(total)}：大面或收跌停的票，按昨日连板排`
  const fresh = members.rows.some((row) => row.date === date)
  return (
    <section className="kc-ec-detail" aria-label={title}>
      <header>
        <span>{title}</span>
        <button type="button" className="kc-ec-close" onClick={onClose}>
          {t`收起`}
        </button>
      </header>
      {members.reason && !fresh ? (
        <p className="kc-ec-empty">
          <ReasonText reason={members.reason} />
        </p>
      ) : !fresh ? (
        <p className="kc-ec-empty">
          <Skeleton shape="inline" label={t`正在取这一天的票…`} />
        </p>
      ) : rows.length === 0 ? (
        <p className="kc-ec-empty">{t`这一天没有这类票`}</p>
      ) : (
        <table className="kc-ec-members">
          <thead>
            <tr>
              <th scope="col">{t`名称`}</th>
              <th scope="col">{t`板块`}</th>
              <th scope="col">{t`涨跌幅`}</th>
              <th scope="col">{t`高点回撤`}</th>
              <th scope="col">{t`低点反弹`}</th>
              <th scope="col">{t`昨日连板`}</th>
              <th scope="col">{t`收盘`}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const symbol = String(row.symbol)
              const name = typeof row.name === 'string' && row.name ? row.name : symbol
              const change = typeof row.changePercent === 'number' ? row.changePercent : null
              const at = row.limitDownClose === true ? t`跌停` : row.limitUpClose === true ? t`涨停` : ''
              return (
                <tr key={symbol}>
                  <th scope="row">
                    <button
                      type="button"
                      className="kc-ec-name"
                      onClick={() => onLink?.(symbol)}
                      title={`${name} ${symbol}`}
                    >
                      <span>{name}</span>
                      <small>{symbol.split('.')[0]}</small>
                    </button>
                  </th>
                  <td>{boardNames[String(row.board)] ?? '—'}</td>
                  <td data-tone={tone(change)}>{fmtSigned(change)}</td>
                  <td data-strong={row.bigLoss === true || undefined}>
                    {fmtRatio(typeof row.drawdownPercent === 'number' ? row.drawdownPercent : null)}
                  </td>
                  <td data-strong={row.bigGain === true || undefined}>
                    {fmtRatio(typeof row.reboundPercent === 'number' ? row.reboundPercent : null)}
                  </td>
                  <td>{typeof row.prevStreak === 'number' ? fmtCount(row.prevStreak) : '—'}</td>
                  <td data-tone={row.limitDownClose === true ? 'down' : row.limitUpClose === true ? 'up' : undefined}>
                    {at}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </section>
  )
}
