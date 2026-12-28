// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui, Trans } from '@lingui/react/macro'
import { ArrowLeft } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  formatAvgPrice,
  formatSignedMoney,
  type Account,
  type Cashflow,
  type LedgerAction,
  type Playbook,
  type Tag,
  type Trade,
  type Trip,
  type TripReview,
} from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { inputClass } from '../../ui/TextInput'
import { DataTable } from '../kit/table/DataTable'
import type { PanelContext } from '../kit/types'
import { tradeInfo, tradeRows, instrumentCode, readSpecs } from '../ledger-tables/ledger-view'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import { tripFillsColumns, tripFillsColumnSpecs, TRIP_FILLS_SORT } from '../ledger-tables/journal-columns'
import { formatDateTimeOrDash, formatDuration, pnlClass } from '../ledger-tables/journal-view'
import { MistakeTagsDialog } from './MistakeTagsDialog'
import { PlaybookCell } from '../ledger-tables/PlaybookCell'
import { mistakeTags, noteHint, noteState, toggleTagId } from './trip-review-view'
import { showTripOnChart } from './trip-focus'
import { excursionItems } from './trip-excursion-view'
import { useTripExcursion } from './use-trip-prices'
import { feesText, tripFills, tripFlows, tripStatusText, type TripRow } from './trips-view'
import type { LedgerOutcome } from '../../ledger/outcome'

// 单笔复盘页（#576，#390，决策记录 0027）：从「交易」页点一笔进来。上面是概要，中间是这一笔的成交，下面是人写的复盘：
// 笔记（4000 字内）、剧本（单选）、错误类型（多选，可建 / 改名 / 删）。复盘是台账里的记录（TripReview，id 就是这一笔的 id），
// 只经 ledgerAction 写，只有界面能写（Agent 写不了，台账层拦）。概要里的数字和「交易」页那一行是同一个 TripRow，不另算。
// 版式参照 TradesViz 的单笔页（概要、成交表、笔记、标签，2026-10-18 读自 https://www.tradesviz.com/，#390 调研）；只参考布局，没有抄代码。

export function TripReviewPage({
  ctx,
  row,
  trip,
  review,
  reviews,
  trades,
  cashflows,
  accounts,
  playbooks,
  tags,
  act,
  onBack,
}: {
  ctx: PanelContext
  row: TripRow
  trip: Trip
  review: TripReview | undefined
  /** 全部复盘（删错误类型前数有几份在用）。 */
  reviews: readonly TripReview[]
  trades: readonly Trade[]
  cashflows: readonly Cashflow[]
  accounts: readonly Account[]
  playbooks: readonly Playbook[]
  tags: readonly Tag[]
  act: (action: LedgerAction) => LedgerOutcome
  onBack: () => void
}) {
  const { t } = useLingui()
  const places = useInstrumentPlaces()
  const specs = useLedgerRead(readSpecs)
  const heading = useRef<HTMLHeadingElement>(null)
  // 从表里进来时表拆掉了，焦点落到标题上（读屏器读出是哪一笔）；返回时由列表把焦点放回这一行
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  const accountName = accounts.find((account) => account.id === row.accountId)?.name ?? '—'
  const fills = useMemo(() => {
    const parts = tripFills(trip, trades)
    return tradeRows(
      parts.map((part) => part.trade),
      accounts,
      places,
    ).map((item, index) => ({ ...item, splitFrom: parts[index]!.splitFrom }))
  }, [trip, trades, accounts, places])

  const orderCount = new Set(fills.flatMap((item) => (item.orderId ? [item.orderId] : []))).size
  const [managing, setManaging] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const write = (patch: { note?: string; playbookId?: string | null; tagIds?: string[] }): boolean => {
    const result = act({ type: 'review.set', id: row.id, account: row.accountId, patch })
    setError(result.ok ? null : result.message)
    return result.ok
  }

  const savedNote = review?.note ?? ''
  const [draft, setDraft] = useState(savedNote)
  const [justSaved, setJustSaved] = useState(false)
  const note = noteState(draft, savedNote)
  // 离开输入框就存；超过字数不存（台账也会拒绝），提示一直写在框下面
  const commitNote = () => {
    if (!note.dirty || note.over > 0) return
    setJustSaved(write({ note: draft }))
  }

  const mistakes = mistakeTags(tags)
  const chosen = new Set(review?.tagIds ?? [])
  const net = formatSignedMoney(row.net, row.pnlCurrency)
  const priceDp = places(row.instrument).price
  const open = row.status === 'open'
  const funding = tripFlows('funding', trip, cashflows)
  const covered = tripFlows('platform_cover', trip, cashflows)
  const spec = specs.get(trip.instrument)
  // 现货没有资金费；合约没记到也写出来，免得以为漏了
  const hasFunding = funding.length > 0 || (spec !== undefined && ['linear', 'inverse'].includes(spec.kind))
  const excursion = useTripExcursion(trip, spec)
  const [chartNote, setChartNote] = useState<string | null>(null)
  const showOnChart = () => {
    const result = showTripOnChart(ctx, trip, Date.now())
    setChartNote(result.ok ? null : result.message)
  }
  const summary: { label: string; value: string; tone?: string; note?: string; test?: string }[] = [
    { label: t`品种`, value: instrumentCode(row.instrument) },
    { label: t`账户`, value: accountName },
    { label: t`方向`, value: row.direction === 'long' ? t`多` : t`空` },
    { label: t`状态`, value: tripStatusText(row) },
    { label: t`进场`, value: `${formatDateTimeOrDash(row.openTime)} @ ${formatAvgPrice(row.avgEntry, priceDp)}` },
    {
      label: t`出场`,
      value: open
        ? t`进行中`
        : `${formatDateTimeOrDash(row.closeTime)} @ ${row.avgExit === null ? '—' : formatAvgPrice(row.avgExit, priceDp)}`,
    },
    { label: t`持仓时长`, value: formatDuration(row.holdMs) },
    {
      label: t`净盈亏`,
      value: net,
      tone: pnlClass(row.net),
      ...(open ? { note: t`只含已平部分，扣了它分摊的手续费` } : {}),
    },
    ...excursionItems(excursion),
    {
      label: t`手续费`,
      value: feesText(row.fees),
      ...(open ? { note: t`其中已平部分分摊 ${feesText(row.closedFees)}` } : {}),
    },
    ...(hasFunding
      ? [
          {
            label: t`资金费`,
            value: funding.length
              ? funding.map((item) => `${formatSignedMoney(item.amount, item.currency)} ${item.currency}`).join(', ')
              : t`没有记录`,
            note: trip.leg === 'net' ? t`没算进净盈亏` : t`没算进净盈亏；多空两边合在一起记`,
            test: 'trip-funding',
          },
        ]
      : []),
    ...(covered.length > 0
      ? [
          {
            label: t`穿仓由平台承担`,
            value: covered
              .map((item) => `${formatSignedMoney(item.amount, item.currency)} ${item.currency}`)
              .join(', '),
            note: t`没算进净盈亏`,
            test: 'trip-platform-cover',
          },
        ]
      : []),
  ]

  return (
    <div className="kc-jr-trip">
      <header className="kc-jr-trip-head">
        <Button onClick={onBack}>
          <ArrowLeft aria-hidden="true" /> <Trans>返回交易列表</Trans>
        </Button>
        <h3 ref={heading} tabIndex={-1}>
          {instrumentCode(row.instrument)} · {row.direction === 'long' ? t`多` : t`空`} ·{' '}
          {formatDateTimeOrDash(row.openTime)}
        </h3>
        <Button onClick={showOnChart}>
          <Trans>在图上打开</Trans>
        </Button>
      </header>
      {chartNote && (
        <p className="kc-jr-error" role="alert">
          {chartNote}
        </p>
      )}

      <dl className="kc-jr-trip-sum">
        {summary.map((item) => (
          <div key={item.label}>
            <dt>{item.label}</dt>
            <dd className={item.tone ? `kc-jr-num ${item.tone}` : undefined}>
              <span data-testid={item.test}>{item.value}</span>
              {item.note && <small data-testid={item.test ? `${item.test}-note` : undefined}>{item.note}</small>}
            </dd>
          </div>
        ))}
      </dl>
      {trip.residue !== '0' && (
        <p className="kc-jr-note-line">
          {t`卖完还剩零头 ${trip.residue} ${spec?.base ?? ''}：不足一个数量步长，交易所卖不掉，这一笔算平完。`}
        </p>
      )}
      {trip.carriedIn !== '0' && (
        <p className="kc-jr-note-line">
          {t`卖出里含以前留下的零头 ${trip.carriedIn} ${spec?.base ?? ''}，按它原来的买价算盈亏。`}
        </p>
      )}
      {(row.missingOpen || row.fromOpening) && (
        <p className="kc-jr-note-line">
          {row.missingOpen ? (
            <Trans>缺开仓数据：平的比仓位多，多出来的这一段没有对应的开仓记录，不算盈亏。</Trans>
          ) : (
            <Trans>从期初仓位开始：开仓价是对账单给的，不是真实成交。</Trans>
          )}
        </p>
      )}

      <section aria-labelledby={`${row.id}-fills`} className="kc-jr-trip-block">
        <h4 id={`${row.id}-fills`}>
          <Trans>本笔成交</Trans> <small>{fills.length}</small>
          {orderCount > 0 && (
            <small>
              {' · '}
              {t`来自 ${orderCount} 张委托，每次成交的手续费在表里`}
            </small>
          )}
        </h4>
        <div className="kc-jr-trip-fills" style={{ ['--rows' as string]: Math.min(fills.length, 8) }}>
          <DataTable
            ctx={ctx}
            columns={tripFillsColumns}
            columnSpecs={tripFillsColumnSpecs}
            sortKey="sortTripFills"
            rows={fills}
            rowId={(item) => item.id}
            label={t`本笔成交表`}
            exportName="trip-fills"
            defaultSort={TRIP_FILLS_SORT}
            rowInfo={tradeInfo}
          />
        </div>
      </section>

      <section aria-labelledby={`${row.id}-review`} className="kc-jr-trip-block kc-jr-trip-review">
        <h4 id={`${row.id}-review`}>
          <Trans>复盘</Trans>
        </h4>
        <label className="kc-jr-trip-field">
          <span>
            <Trans>笔记</Trans>
          </span>
          <textarea
            aria-label={t`复盘笔记`}
            className={inputClass({ multiline: true, className: 'kc-jr-textarea kc-jr-trip-note' })}
            rows={6}
            value={draft}
            aria-invalid={note.over > 0}
            aria-describedby={`${row.id}-note-hint`}
            placeholder={t`这笔为什么进、为什么出、哪里做得对、哪里可以改`}
            onChange={(event) => {
              setDraft(event.target.value)
              setJustSaved(false)
            }}
            onBlur={commitNote}
          />
          <small id={`${row.id}-note-hint`} className={note.over > 0 ? 'kc-jr-error' : 'kc-jr-trip-hint'}>
            {noteHint(note)}
            {note.over === 0 && note.dirty && ` · ${t`离开输入框时保存`}`}
            {note.over === 0 && !note.dirty && justSaved && ` · ${t`已保存`}`}
          </small>
        </label>

        <div className="kc-jr-trip-field">
          <span id={`${row.id}-playbook`}>
            <Trans>剧本</Trans>
          </span>
          <PlaybookCell
            value={review?.playbookId ?? null}
            playbooks={playbooks}
            label={t`这一笔的剧本`}
            onPick={(playbookId) => write({ playbookId })}
          />
        </div>

        <fieldset className="kc-jr-trip-field kc-jr-trip-tags">
          <legend>
            <Trans>错误类型</Trans>
          </legend>
          {mistakes.length === 0 ? (
            <p className="kc-jr-trip-hint">
              <Trans>还没有错误类型。先「管理错误类型」建几个，再在这里勾选。</Trans>
            </p>
          ) : (
            <div className="kc-jr-trip-tag-grid">
              {mistakes.map((tag) => (
                <Checkbox
                  key={tag.id}
                  checked={chosen.has(tag.id)}
                  onChange={(on) => write({ tagIds: toggleTagId(review?.tagIds ?? [], tag.id, on) })}
                >
                  {tag.name}
                </Checkbox>
              ))}
            </div>
          )}
          <Button size="sm" onClick={() => setManaging(true)}>
            <Trans>管理错误类型…</Trans>
          </Button>
        </fieldset>

        {error && (
          <p className="kc-jr-error" role="alert">
            {error}
          </p>
        )}
      </section>
      {managing && <MistakeTagsDialog tags={tags} reviews={reviews} onClose={() => setManaging(false)} act={act} />}
    </div>
  )
}
