// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { formatAmount, formatMoneyAmount, type Dec, type Money } from '@katanaview/ledger'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { textOptions } from '../../i18n/text'
import { translateText } from '../../i18n/translate-message'
import { formatDateTime, formatTimeOrDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Segmented } from '../../ui/Segmented'
import { useBoxWidth } from '../../ui/use-box-width'
import { useShortPanel } from '../kit/use-short-panel'
import {
  axisTicks,
  BOOK_SCOPES,
  type BookOverview,
  type BookScope,
  type OverviewBy,
  type OverviewSegment,
  type UsdRate,
} from '../ledger-tables/book-overview'
import '../../styles/book-header.css'

// 仓位簿头部（#3528 T2–T4、T6）。照 Talos 的 Portfolio Management › Overview（公开演示视频 v2、v3）：
// 上面一排空头合计、净仓、多头合计；下面 0 轴往右是多、往左是空，分两行，按币或按合约分段；悬停一段其余变暗，出名字和金额。
// 跟 Talos 不同的：多一个「合计权益」（Talos 放在组合选择器里），和断开、缺数、折算价的说明行。

const MASK = '••••'

/** 12.35K、−1.20M：段上和刻度上的短写法；整数金额写在悬停里。 */
export function shortAmount(value: number): string {
  const size = Math.abs(value)
  const [unit, by] = size >= 1e9 ? ['B', 1e9] : size >= 1e6 ? ['M', 1e6] : size >= 1e3 ? ['K', 1e3] : ['', 1]
  const scaled = size / by
  const text = scaled.toFixed(scaled >= 100 || scaled === Math.round(scaled) ? 0 : scaled >= 10 ? 1 : 2)
  return `${value < 0 ? '−' : ''}${text}${unit}`
}

/** 颜色跟着币走，不跟着大小走：价一跳名次换了颜色也不换。不用绿、玫红、金三档，挨着涨跌色会读成涨跌。 */
const PALETTE = ['var(--series-1)', 'var(--series-2)', 'var(--series-6)', 'var(--series-4)']
function colorsOf(segments: readonly OverviewSegment[]): ReadonlyMap<string, string> {
  const rest = [...new Set(segments.flatMap((row) => (row.base === null ? [] : [row.base])))].sort()
  // 比色数多的，后面的同色降一档明度，相邻两段仍分得开
  return new Map(
    rest.map((base, index) => {
      const color = PALETTE[index % PALETTE.length]!
      const round = Math.floor(index / PALETTE.length)
      return [
        base,
        round === 0 ? color : `color-mix(in srgb, ${color} ${Math.max(35, 100 - round * 32)}%, var(--bg-400))`,
      ]
    }),
  )
}

export function BookHeader({
  overview,
  scope,
  scopes,
  onScope,
  by,
  onBy,
  privacy,
  onPick,
  nameOf,
  lead,
  tail,
}: {
  lead?: ReactNode
  tail?: ReactNode
  overview: BookOverview
  scope: BookScope
  scopes: readonly BookScope[]
  onScope: (scope: BookScope) => void
  by: OverviewBy
  onBy: (by: OverviewBy) => void
  privacy: boolean
  /** 点一段：同联动组的图换到那个品种。 */
  onPick: (instrument: string) => void
  /** 品种在目录里的名字（A 股写简称）；没有是 undefined。 */
  nameOf: (instrument: string) => string | undefined
}) {
  const { t } = useLingui()
  const [body, setBody] = useState<HTMLElement | null>(null)
  const short = useShortPanel(body)
  const { currency } = overview
  const money = (value: Dec | null) =>
    value === null ? '—' : privacy ? MASK : formatMoneyAmount(value.toFixed(), currency).replace('-', '−')
  // 有持仓但一个都没算进来（没行情、没汇率）：写「—」，写 0 会读成没有敞口
  const blind = overview.segments.length === 0 && (overview.unpriced > 0 || overview.apart.positions.length > 0)
  const total = (name: string, value: Dec, side: 'long' | 'short' | 'net') => (
    <span className={`kc-bo-total is-${side}`} data-slot={`book-${side}`}>
      {name}
      <b className={value.isZero() || side === 'net' ? undefined : side === 'long' ? 'is-up' : 'is-down'}>
        {money(blind ? null : value)}
      </b>
      <i>{currency}</i>
    </span>
  )
  const notes = <Notes overview={overview} privacy={privacy} />
  const counted = overview.accounts.filter(
    ({ amount }) => amount !== null && !overview.apart.equity.some((item) => item.currency === amount.currency),
  ).length
  return (
    <section
      className={`kc-bo${short ? ' is-short' : ''}`}
      aria-label={t`所有账户合计`}
      ref={(element) => setBody(element?.parentElement ?? null)}
    >
      <div className="kc-bo-head">
        {lead}
        {scopes.length > 1 && (
          <Segmented
            size="sm"
            label={t`看哪一组账户`}
            value={scope}
            options={textOptions(BOOK_SCOPES.filter(([id]) => scopes.includes(id)))}
            onValue={(value) => onScope(value as BookScope)}
          />
        )}
        <span className="kc-bo-equity" data-slot="book-equity">
          {t`合计权益`}
          <b>{money(overview.equity)}</b>
          <i>{currency}</i>
          <small>
            {counted === overview.accounts.length
              ? t`${plural(counted, { other: '# 个账户' })}`
              : t`${plural(overview.accounts.length, { other: '# 个账户' })}，算进 ${counted} 个`}
          </small>
        </span>
        {short && notes}
        <span className="kc-bo-by">
          <Segmented
            size="sm"
            label={t`横条怎么分`}
            value={by}
            options={[
              ['instrument', t`按合约`],
              ['base', t`按币`],
            ]}
            onValue={(value) => onBy(value as OverviewBy)}
          />
        </span>
        {tail}
      </div>
      {!short && notes}
      <div className="kc-bo-totals">
        {total(t`空头合计`, overview.short, 'short')}
        {total(t`净仓`, overview.net, 'net')}
        {total(t`多头合计`, overview.long, 'long')}
      </div>
      {overview.segments.length > 0 && (
        <Bars overview={overview} short={short} privacy={privacy} onPick={onPick} nameOf={nameOf} />
      )}
    </section>
  )
}

/** 数字为什么不全、停在几点、按什么价折：有才写。 */
function Notes({ overview, privacy }: { overview: BookOverview; privacy: boolean }) {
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
    ...stopped.map((row) => ({
      key: `stop:${row.id}`,
      text: t`${row.name} 断开了，数字停在 ${formatTimeOrDateTime(row.stoppedAt!, undefined, zone)}`,
      title: formatDateTime(row.stoppedAt!, zone),
    })),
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
    rate.from === 'okx'
      ? t`OKX 现价`
      : rate.from === 'venue'
        ? t`交易所折算`
        : rate.date
          ? t`欧洲央行 ${rate.date} 日参考价`
          : t`欧洲央行日参考价`
  if (warnings.length === 0 && overview.rates.length === 0) return null
  return (
    <p className="kc-bo-notes">
      {warnings.map((row) => (
        <span key={row.key} className="is-warn" role="status" title={row.title}>
          {row.text}
        </span>
      ))}
      {overview.rates.map(({ currency: code, rate }) => (
        <span
          key={code}
        >{t`1 ${code} = ${formatAmount(rate.usd.decimalPlaces(4).toFixed())} ${currency}（${from(rate)}）`}</span>
      ))}
    </p>
  )
}

function Bars({
  overview,
  short,
  privacy,
  onPick,
  nameOf,
}: {
  overview: BookOverview
  short: boolean
  privacy: boolean
  onPick: (instrument: string) => void
  nameOf: (instrument: string) => string | undefined
}) {
  const { t } = useLingui()
  const box = useRef<HTMLDivElement>(null)
  const width = useBoxWidth(box, 600)
  const [active, setActive] = useState<string | null>(null)
  const min = overview.short.toNumber()
  const max = overview.long.toNumber()
  const span = max - min
  const at = (value: number) => ((value - min) / span) * 100
  const colors = colorsOf(overview.segments)
  const label = (row: OverviewSegment) =>
    row.base === null ? t`其他 ${row.folded} 样` : row.base.includes('.') ? parseSymbolRef(row.base).code : row.base
  const lanes = (['long', 'short'] as const).map((side) => {
    let edge = 0
    const rows = overview.segments
      .filter((row) => row.side === side)
      .map((row) => {
        const value = row.value.toNumber()
        const from = edge
        edge += value
        return { row, value, left: at(Math.min(from, edge)), size: (Math.abs(value) / span) * 100 }
      })
    return { side, rows }
  })
  const picked = lanes.flatMap((lane) => lane.rows).find(({ row }) => row.key === active)
  const total = (side: 'long' | 'short') => (side === 'long' ? overview.long : overview.short)
  const amount = (value: Dec) =>
    privacy ? MASK : `${formatMoneyAmount(value.toFixed(), overview.currency).replace('-', '−')} ${overview.currency}`
  return (
    <div className="kc-bo-bars" ref={box} onPointerLeave={() => setActive(null)}>
      {lanes.map(({ side, rows }) => (
        <div key={side} className={`kc-bo-lane is-${side}`}>
          {rows.map(({ row, value, left, size }) => {
            const pixels = (size / 100) * width
            const name = label(row)
            const roomy = pixels >= Math.max(44, name.length * 7 + 10)
            return (
              <button
                key={row.key}
                type="button"
                className={`kc-bo-seg${active !== null && active !== row.key ? ' is-dim' : ''}${row.base === null ? ' is-rest' : ''}`}
                data-key={row.key}
                style={
                  {
                    left: `${left}%`,
                    width: `${size}%`,
                    '--seg': row.base === null ? 'var(--ink-300)' : colors.get(row.base),
                  } as CSSProperties
                }
                aria-label={`${side === 'long' ? t`多` : t`空`} ${name} ${amount(row.value)}`}
                onPointerEnter={() => setActive(row.key)}
                onFocus={() => setActive(row.key)}
                onBlur={() => setActive(null)}
                onClick={() => onPick(row.instrument)}
              >
                {!short && roomy && (
                  <>
                    <span>{name}</span>
                    <span>{privacy ? MASK : shortAmount(value)}</span>
                  </>
                )}
              </button>
            )
          })}
        </div>
      ))}
      {!short && (
        <div className="kc-bo-axis" aria-hidden="true">
          {axisTicks(min, max, Math.max(2, Math.floor(width / 90))).map((tick) => (
            <span
              key={tick}
              className={`${tick === 0 ? 'is-zero' : ''}${at(tick) > 97 ? ' is-end' : ''}`}
              style={{ left: `${at(tick)}%` }}
            >
              {privacy ? '' : tick === 0 ? '0' : shortAmount(tick)}
            </span>
          ))}
        </div>
      )}
      <span className="kc-bo-zero" style={{ left: `${at(0)}%` }} aria-hidden="true" />
      {picked && (
        <div
          className="kc-bo-tip"
          role="tooltip"
          style={{
            left: Math.min(
              Math.max(0, ((picked.left + picked.size / 2) / 100) * width - 110),
              Math.max(0, width - 220),
            ),
          }}
        >
          <b>
            {picked.row.side === 'long' ? t`多` : t`空`} {label(picked.row)}
            {picked.row.base?.includes('.') && (
              <small>{translateText(parseSymbolRef(picked.row.base).venue?.name ?? '')}</small>
            )}
          </b>
          {nameOf(picked.row.instrument) && picked.row.base !== null && <small>{nameOf(picked.row.instrument)}</small>}
          <span className="kc-bo-tip-value">{amount(picked.row.value)}</span>
          <small>
            {picked.row.side === 'long'
              ? t`占多头 ${picked.row.value.div(total('long')).times(100).toFixed(1)}%`
              : t`占空头 ${picked.row.value.div(total('short')).times(100).toFixed(1)}%`}
          </small>
          <dl>
            {picked.row.accounts.slice(0, 5).map((row) => (
              <div key={row.name}>
                <dt>{row.name}</dt>
                <dd>{privacy ? MASK : shortAmount(row.value.toNumber())}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  )
}
