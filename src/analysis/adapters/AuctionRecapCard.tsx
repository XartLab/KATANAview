// SPDX-License-Identifier: AGPL-3.0-only
import { Button, Popover, PopoverContent, PopoverTrigger } from '@katana-ui/react'
import type { AuctionPhase, AuctionRecap, RecapMember, RecapRole } from '@katanaview/market/cn-auction'
import { useLingui } from '@lingui/react/macro'
import { InfoIcon } from 'lucide-react'
import { use } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { UpDownContext } from './board-cell'
import { formatValue } from '../format'

// 竞价对照卡（#2666，TSP R08「复盘里注入竞价对照」）：那天竞价强的票（风向标）后来怎样。四个数：开盘买入收红的占比、开盘到收盘的均值
// （旁边写全部竞价票的均值当参照）、次日、最好与最差；每个数点开看是哪几只，点名字联动品种。下面一排小柱是名单里每只的开盘到收盘，
// 竞价就封涨停（买不进）的画空心方块，当日没数的画灰点。「竞价」件与复盘总结格（BriefTile）共用这一张卡。
// 数是市场包 cn-auction.ts 的 auctionRecap（百分数），同 cn.auctionRecap 给 Agent 的是同一份算法。
// TSP 的同名卡（frontend/src/custom/abnormal/Page.tsx 的 BenchmarkCard，2fcd397）只写名单与「当日开收均值」；这里多命中率、参照、次日与名单分布。

const pct = (value: number | null) => formatValue(value === null ? null : value / 100, 'percent', { signed: true })

function Num({ value, big }: { value: number | null; big?: boolean }) {
  const text = pct(value)
  return <span className={`kc-auc-num${big ? ' is-big' : ''}${text.tone ? ` is-${text.tone}` : ''}`}>{text.text}</span>
}

/** 名单里的一行：名字（点了联动）与一个数，或没有数的原因。 */
function MemberLine({
  member,
  value,
  note,
  onLink,
}: {
  member: RecapMember
  value: number | null
  note?: string
  onLink: (symbol: string) => void
}) {
  return (
    <li className="kc-auc-member">
      <Button variant="link" className="kc-auc-link" onClick={() => onLink(member.symbol)} title={member.symbol}>
        {member.name}
      </Button>
      {value === null && note ? <span className="kc-auc-muted">{note}</span> : <Num value={value} />}
    </li>
  )
}

/** 一个数：按钮本身是数，点开看名单。 */
function Metric({
  label,
  value,
  sub,
  list,
  title,
}: {
  label: string
  value: ReactNode
  sub: ReactNode
  list: ReactNode
  title: string
}) {
  const updown = use(UpDownContext)
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" className="kc-auc-metric" aria-haspopup="dialog">
          <span className="kc-auc-metric-label">{label}</span>
          <span className="kc-auc-metric-value">{value}</span>
          <span className="kc-auc-metric-sub">{sub}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="kc-auc-pop" data-updown={updown}>
        <p className="kc-auc-pop-title">{title}</p>
        {list}
      </PopoverContent>
    </Popover>
  )
}

export function AuctionRecapCard({
  vane,
  all,
  date,
  phase,
  missedAt,
  onLink,
  compact = false,
}: {
  vane: AuctionRecap
  all: AuctionRecap
  /** 数据那一天（YYYY-MM-DD）。 */
  date: string
  phase: AuctionPhase
  /** 没存到 09:25 的结果时，最后一份快照的时刻（HH:MM）：这时不出对照的数。 */
  missedAt?: string | null
  onLink: (symbol: string) => void
  /** 看板的小格里画成两行（标题一行、四个数一行），不画名单分布与最好最差：表才是格子里的主角。 */
  compact?: boolean
}) {
  const updown = use(UpDownContext)
  const { t } = useLingui()
  const roleText: Record<RecapRole, string> = {
    hit: t`收红`,
    miss: t`没收红`,
    sealed: t`竞价封涨停，买不进`,
    void: t`当日没有数`,
  }
  const noteText = (member: RecapMember) =>
    member.nextNote === 'pending'
      ? t`未收盘`
      : member.nextNote === 'suspended'
        ? t`停牌`
        : member.nextNote === 'noData'
          ? t`存档没有`
          : '—'
  const day = date.slice(5)
  const rule = (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="icon" variant="ghost" className="kc-auc-info" aria-label={t`竞价对照的口径`}>
          <InfoIcon aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="kc-auc-rule" data-updown={updown}>
        {t`风向标：竞价涨幅不低于 3% 的票里，按竞价金额取前 10 只。收红：开盘买入、收盘高于开盘；竞价就封住涨停的买不进，不算。次日：次日收盘对次日昨收。15:05 之前按现价算。`}
      </PopoverContent>
    </Popover>
  )
  const head = (
    <header className="kc-auc-recap-head">
      <span className="kc-auc-recap-title">{t`竞价对照`}</span>
      <span className="kc-auc-recap-meta">
        {vane.count > 0 ? t`${day} · 风向标 ${vane.count} 只` : day}
        {phase === 'intraday' && <span className="kc-auc-tag">{t`盘中 · 按现价`}</span>}
      </span>
      {rule}
    </header>
  )
  if (missedAt && phase !== 'before' && phase !== 'live')
    return (
      <section className="kc-auc-recap is-waiting" aria-label={t`竞价对照`}>
        {head}
        <p>{t`没存到 09:25 的竞价结果（最后一份 ${missedAt}），对照算不了。`}</p>
      </section>
    )
  if (phase === 'before' || phase === 'live')
    return (
      <section className="kc-auc-recap is-waiting" aria-label={t`竞价对照`}>
        {head}
        <p className="kc-auc-muted">
          {phase === 'live' ? t`竞价还在进行，09:25 出结果后才有对照。` : t`还没到竞价时段（09:15 开始）。`}
        </p>
      </section>
    )
  if (vane.count === 0)
    return (
      <section className="kc-auc-recap is-empty" aria-label={t`竞价对照`}>
        {head}
        <p className="kc-auc-muted">
          {t`这一天没有竞价涨幅到 3% 的票，风向标是空的。`}{' '}
          {all.avgFromOpen !== null && (
            <>
              {t`全部竞价票开盘到收盘平均`} <Num value={all.avgFromOpen} />
            </>
          )}
        </p>
      </section>
    )
  const byOpen = [...vane.members].sort((a, b) => (b.fromOpen ?? -Infinity) - (a.fromOpen ?? -Infinity))
  const groups: RecapRole[] = ['hit', 'miss', 'sealed', 'void']
  const maxAbs = Math.max(0.01, ...vane.members.map((member) => Math.abs(member.fromOpen ?? 0)))
  const nextPending = vane.nextCount === 0 && vane.members.some((member) => member.nextNote === 'pending')
  return (
    <section className={`kc-auc-recap${compact ? ' is-compact' : ''}`} aria-label={t`竞价对照`}>
      {head}
      <div className="kc-auc-recap-body">
        <div className="kc-auc-metrics">
          <Metric
            label={t`开盘买入收红`}
            title={t`风向标里开盘买入的 ${vane.buyable} 只，收红 ${vane.hits} 只`}
            value={
              <span className="kc-auc-num is-big">{vane.hitRate === null ? '—' : `${Math.round(vane.hitRate)}%`}</span>
            }
            sub={
              <>
                {t`${vane.hits} / ${vane.buyable} 只`}
                {vane.sealed > 0 && <span className="kc-auc-muted"> · {t`封板 ${vane.sealed}`}</span>}
              </>
            }
            list={groups.map((role) => {
              const members = vane.members.filter((member) => member.role === role)
              return members.length === 0 ? null : (
                <div key={role} className="kc-auc-pop-group">
                  <p className="kc-auc-pop-sub">{t`${roleText[role]} · ${members.length} 只`}</p>
                  <ul>
                    {members.map((member) => (
                      <MemberLine
                        key={member.symbol}
                        member={member}
                        value={member.fromOpen}
                        note={t`停牌`}
                        onLink={onLink}
                      />
                    ))}
                  </ul>
                </div>
              )
            })}
          />
          <Metric
            label={t`开盘到收盘 · 均值`}
            title={t`风向标每只的开盘到收盘（不含买不进的）`}
            value={<Num value={vane.avgFromOpen} big />}
            sub={
              <>
                {t`全部竞价票`} <Num value={all.avgFromOpen} />
              </>
            }
            list={
              <ul>
                {byOpen.map((member) => (
                  <MemberLine
                    key={member.symbol}
                    member={member}
                    value={member.role === 'sealed' ? null : member.fromOpen}
                    note={member.role === 'sealed' ? t`买不进` : t`停牌`}
                    onLink={onLink}
                  />
                ))}
              </ul>
            }
          />
          <Metric
            label={t`次日`}
            title={nextPending ? t`次日还没收盘` : t`风向标的次日涨跌（次日收盘对次日昨收）`}
            value={<Num value={vane.avgNextChange} big />}
            sub={nextPending ? t`次日未收盘` : t`${vane.nextUp} / ${vane.nextCount} 只收红`}
            list={
              <ul>
                {[...vane.members]
                  .sort((a, b) => (b.nextChange ?? -Infinity) - (a.nextChange ?? -Infinity))
                  .map((member) => (
                    <MemberLine
                      key={member.symbol}
                      member={member}
                      value={member.nextChange}
                      note={noteText(member)}
                      onLink={onLink}
                    />
                  ))}
              </ul>
            }
          />
          {!compact && (
            <div className="kc-auc-metric is-extremes">
              <span className="kc-auc-metric-label">{t`最好 / 最差`}</span>
              {[vane.best, vane.worst].map((member, index) =>
                member ? (
                  <span key={index === 0 ? 'best' : 'worst'} className="kc-auc-extreme">
                    <Button
                      variant="link"
                      className="kc-auc-link"
                      onClick={() => onLink(member.symbol)}
                      title={member.symbol}
                    >
                      {member.name}
                    </Button>
                    <Num value={member.fromOpen} />
                  </span>
                ) : (
                  <span key={index === 0 ? 'best' : 'worst'} className="kc-auc-muted">
                    —
                  </span>
                ),
              )}
            </div>
          )}
        </div>
        {!compact && (
          <ol className="kc-auc-dist" aria-label={t`风向标每只的开盘到收盘`}>
            {vane.members.map((member) => {
              const value = member.fromOpen
              const share = value === null ? 0 : Math.abs(value) / maxAbs
              const label = `${member.name} ${member.role === 'sealed' ? t`竞价封涨停` : pct(value).text}`
              return (
                <li key={member.symbol}>
                  <button
                    type="button"
                    className={`kc-auc-dist-item is-${member.role}${value !== null && value > 0 ? ' is-up' : value !== null && value < 0 ? ' is-down' : ''}`}
                    style={{ '--share': share } as CSSProperties}
                    title={label}
                    aria-label={label}
                    onClick={() => onLink(member.symbol)}
                  />
                  <span className="kc-auc-dist-name" aria-hidden="true">
                    {member.name}
                  </span>
                </li>
              )
            })}
          </ol>
        )}
      </div>
    </section>
  )
}
