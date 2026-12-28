// SPDX-License-Identifier: AGPL-3.0-only
import { coreMetrics, type FinancialReport, type Metric } from '@katanaview/market/cn-financials'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { useLingui } from '@lingui/react/macro'
import { use, useMemo, useState } from 'react'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import { StaleNote } from '../../ui/StaleNote'
import type { Stale } from '../format'
import { Segmented } from '../../ui/Segmented'
import {
  cellOf,
  compareRow,
  COMPARE_LINES,
  COMPARE_MAX,
  COMPARE_MIN,
  defaultCompare,
  financialsAt,
  hasBasis,
  METRIC_CARDS,
  numberText,
  percentText,
  periodName,
  reasonText,
  scaleOf,
  STATEMENTS,
  toneOf,
  toneOfShown,
  type Basis,
  type CompareLine,
  type FinancialsAt,
  type Line,
  type StatementId,
} from '../financials-model'
import { FinAiContext } from '../fin-brief/slot'
import '../../styles/financials.css'

// 财务分析（#2756，TSP C01–C03）：品种详情的「财务」与看板内置工具「财务分析」共用这一个件。
// 上面一行写清是哪一期、哪天公布、按哪天对齐；下面九张核心指标卡；再下面是三表与报告期对比的页签（报告期为列、科目为行，首列冻结、横向滚）。
// 窄格（容器宽 ≤ 420px，看板 380px 的格、品种详情）由 financials.css 的容器查询降级：指标卡两列、表字小一档。
// 行情类的面不加装饰动效（AGENTS.md 界面技能表的取舍）：切页签、切口径都是即时的。
// 「AI 财务分析」（#3009）：给了 symbol、面板又放了插口（fin-brief/slot.ts）时，工具条右端一个按钮，点开在工具条下面展开那一块。

type Tab = StatementId | 'compare'

export type FinancialsViewProps = {
  /** 数据集 cn.financials 的行；还在取或取不到时是 null。 */
  rows: readonly DatasetRow[] | null
  /** 取不到的原因（有原因就画原因，不画空表）。 */
  reason?: string | Problem | null
  /** 按哪天对齐（北京时间 YYYY-MM-DD）：交易日 D 只看得到 D 之前公告的。 */
  date: string | null
  /** date 来自回放（回放时间游标）：标出来，免得当成今天。 */
  replay?: boolean
  /** 表格限高（品种详情里整块跟着面板滚，表头要冻结就得让表自己滚）。 */
  bounded?: boolean
  /** 定时重取失败、画的是上一次的表：顶上写停在什么时候和为什么（决策记录 0037）。 */
  stale?: Stale | null
  /** 哪只票（「AI 财务分析」按它请 Agent 写、找历史稿）；不给就没有那个按钮。 */
  symbol?: string | null
}

export function FinancialsView({
  rows,
  reason,
  date,
  replay = false,
  bounded = false,
  stale = null,
  symbol = null,
}: FinancialsViewProps) {
  const { t } = useLingui()
  const data = useMemo(() => (rows ? financialsAt(rows, date) : null), [rows, date])
  if (reason)
    return (
      <div className="kc-fin" data-state="unavailable">
        <p className="kc-fin-empty">
          <ReasonText reason={reason} />
        </p>
      </div>
    )
  if (!data)
    return (
      <div className="kc-fin" data-state="loading">
        <p className="kc-fin-empty">{t`正在取财务报表…`}</p>
      </div>
    )
  const view = (
    <Loaded
      data={data}
      date={date}
      replay={replay}
      bounded={bounded}
      ai={symbol && rows ? { symbol, rows, date } : null}
    />
  )
  if (!stale) return view
  return (
    <div className="kc-fin-stale">
      <StaleNote at={stale.at} reason={stale.reason} />
      {view}
    </div>
  )
}

function Loaded({
  data,
  date,
  replay,
  bounded,
  ai,
}: {
  data: FinancialsAt
  date: string | null
  replay: boolean
  bounded: boolean
  ai: { symbol: string; rows: readonly DatasetRow[]; date: string | null } | null
}) {
  const { t } = useLingui()
  const slot = use(FinAiContext)
  const [tab, setTab] = useState<Tab>('income')
  const [basis, setBasis] = useState<Basis>('cumulative')
  const latest = data.cumulative[0]
  const pit = <PitNote date={date} replay={replay} />
  if (!latest) {
    const first = data.pending[0]
    return (
      <div className="kc-fin" data-state="empty">
        <div className="kc-fin-head">{pit}</div>
        <p className="kc-fin-empty">
          {first
            ? t`截至 ${date ?? ''} 还没有已公布的报告：最早一份 ${first.announceDate} 公告，次日起才看得到`
            : t`这只票还没有财务报告`}
        </p>
        <Notes data={data} />
      </div>
    )
  }
  const metrics = coreMetrics(data.cumulative, latest)
  const statement = tab === 'compare' ? null : tab
  const basisOn = statement === null || hasBasis(statement)
  const reports = basis === 'quarter' && basisOn ? data.quarter : data.cumulative
  return (
    <div className={`kc-fin${bounded ? ' is-bounded' : ''}`} data-state="ready" data-period={latest.periodEnd}>
      <div className="kc-fin-head">
        <span className="kc-fin-period" data-testid="fin-latest">
          <b>{periodName(latest)}</b>
          <span>{t`报告期 ${latest.periodEnd}`}</span>
          <span>{t`公告 ${latest.announceDate}`}</span>
          {latest.revised && <RevisedTag />}
        </span>
        {pit}
      </div>
      <ul className="kc-fin-cards" aria-label={t`核心指标`}>
        {METRIC_CARDS.map((card) => (
          <MetricCard
            key={card.id}
            id={card.id}
            label={card.label()}
            title={card.title()}
            kind={card.kind}
            toned={card.toned}
            metric={metrics[card.id]}
          />
        ))}
      </ul>
      <div className="kc-fin-bar">
        <Segmented
          size="sm"
          label={t`报表`}
          value={tab}
          options={[
            ['income', t`利润表`],
            ['balance', t`资产负债表`],
            ['cashFlow', t`现金流量表`],
            ['compare', t`报告期对比`],
          ]}
          onValue={(value) => setTab(value as Tab)}
        />
        <Segmented
          size="sm"
          label={t`口径`}
          value={basisOn ? basis : 'cumulative'}
          options={[
            ['cumulative', t`累计`],
            ['quarter', t`单季`],
          ]}
          disabled={basisOn ? undefined : { quarter: t`资产负债表是期末时点数，不分累计与单季` }}
          onValue={(value) => setBasis(value as Basis)}
        />
        {slot && ai && <slot.Button {...ai} />}
      </div>
      {slot && ai && <slot.Panel {...ai} />}
      {statement === null ? (
        <Compare reports={reports} basis={basis} />
      ) : (
        <Statement
          lines={STATEMENTS[statement]}
          reports={reports}
          label={t`报表`}
          basis={basisOn ? (basis === 'quarter' ? t`单季` : t`累计`) : t`期末`}
        />
      )}
      <Notes data={data} />
    </div>
  )
}

function PitNote({ date, replay }: { date: string | null; replay: boolean }) {
  const { t } = useLingui()
  const title = t`按公告日对齐：交易日只看得到前一天及以前公告的数（公告多在盘后，次日才算数）；回放时看不到当时还没公布的数，更正公告也是次日才换成新版。`
  return (
    <span className="kc-fin-pit" title={title} data-testid="fin-pit">
      {replay ? t`回放` : t`按公告日对齐`}
      {date && <span className="kc-fin-pit-date">{t`截至 ${date}`}</span>}
    </span>
  )
}

function RevisedTag({ announced }: { announced?: string }) {
  const { t } = useLingui()
  return (
    <span
      className="kc-fin-tag"
      title={announced ? t`这一期有更正公告，看到的是 ${announced} 的更正版` : t`这一期有更正公告，看到的是更正版`}
    >
      {t`更正`}
    </span>
  )
}

function metricText(metric: Metric, kind: 'ratio' | 'perShare' | 'times', signed: boolean): string {
  if (metric.value === null) return '—'
  if (kind === 'ratio') return percentText(metric.value, signed)
  if (kind === 'times') return numberText(metric.value, { divisor: 1, unit: '' })
  return numberText(metric.value, { divisor: 1, unit: '' }, { kind: 'perShare' })
}

function MetricCard({
  id,
  label,
  title,
  kind,
  toned,
  metric,
}: {
  id: string
  label: string
  title: string
  kind: 'ratio' | 'perShare' | 'times'
  toned?: boolean
  metric: Metric
}) {
  const { t } = useLingui()
  const tone = toned ? toneOf(metric.value) : null
  const unit = metric.value === null ? null : kind === 'perShare' ? t`元` : kind === 'times' ? t`倍` : null
  // 推算的口径（市场包 cn-financials.ts 的 coreMetrics），写给悬停看。
  const derivedTitle =
    id === 'eps'
      ? t`上游没给，按 归母净利润 ÷ 总股本 推算`
      : id === 'bps'
        ? t`上游没给，按 归母所有者权益 ÷ 总股本 推算`
        : id === 'roe'
          ? t`上游没给，按 归母净利润 ÷ 期末归母所有者权益 推算（摊薄，不年化）`
          : undefined
  return (
    <li className="kc-fin-card" data-metric={id}>
      <span className="kc-fin-card-label" title={title}>
        {label}
        {metric.derived && (
          <span className="kc-fin-card-note" title={derivedTitle}>
            {t`推算`}
          </span>
        )}
      </span>
      <span
        className={`kc-fin-card-value${tone ? ` is-${tone}` : ''}${metric.value === null ? ' is-missing' : ''}`}
        title={metric.value === null ? reasonText(metric.reason) : undefined}
      >
        {metric.value === null ? `— ${reasonText(metric.reason)}` : metricText(metric, kind, Boolean(toned))}
        {unit && <small>{unit}</small>}
      </span>
    </li>
  )
}

function PeriodHead({ report }: { report: FinancialReport }) {
  const { t } = useLingui()
  return (
    <th scope="col" className="kc-fin-col" data-period={report.periodEnd}>
      <span className="kc-fin-col-name">
        {periodName(report)}
        {report.revised && <RevisedTag announced={report.announceDate} />}
      </span>
      <span className="kc-fin-col-date">{t`${report.announceDate.slice(5)} 公告`}</span>
    </th>
  )
}

function Statement({
  lines,
  reports,
  label,
  basis,
}: {
  lines: readonly Line[]
  reports: readonly FinancialReport[]
  label: string
  /** 表头角上写口径（累计 / 单季 / 期末），工具条滚开或截图时也知道看的是哪种数。 */
  basis: string
}) {
  const { t } = useLingui()
  return (
    <div className="kc-fin-scroll" role="region" aria-label={label} tabIndex={0}>
      <table className="kc-fin-table">
        <thead>
          <tr>
            <th scope="col" className="kc-fin-item">
              {t`科目`}
              <small>{basis}</small>
            </th>
            {reports.map((report) => (
              <PeriodHead key={report.periodEnd} report={report} />
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((item) => {
            const cells = reports.map((report) => cellOf(reports, report, item.field))
            const scale = scaleOf(
              item.kind,
              cells.map((cell) => cell.value),
            )
            return (
              <tr
                key={item.field}
                data-field={item.field}
                className={`${item.strong ? 'is-strong' : ''}${item.indent ? ' is-indent' : ''}`.trim() || undefined}
              >
                <th scope="row" className="kc-fin-item">
                  <span>{item.label()}</span>
                  <small>{scale.unit}</small>
                </th>
                {cells.map((cell, index) => (
                  <td key={reports[index].periodEnd} className="kc-fin-num">
                    {cell.value === null ? (
                      <span className="kc-fin-dash" title={reasonText(cell.why)}>
                        —
                      </span>
                    ) : (
                      <span className="kc-fin-val">{numberText(cell.value, scale, { kind: item.kind })}</span>
                    )}
                    <Yoy metric={cell.yoy} hidden={cell.value === null} />
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** 格子里第二行的同比：上色走 token 的涨跌色；算不出的写「—」，悬停说原因（缺去年同期的不写原因，最早几期都这样）。 */
function Yoy({ metric, hidden }: { metric: Metric; hidden?: boolean }) {
  const { t } = useLingui()
  if (hidden) return <span className="kc-fin-yoy" />
  const shown = metric.value === null ? '' : percentText(metric.value, true)
  const tone = toneOfShown(metric.value, shown)
  return (
    <span
      className={`kc-fin-yoy${tone ? ` is-${tone}` : ''}`}
      title={metric.value === null && metric.reason !== 'missing' ? reasonText(metric.reason) : t`同比`}
    >
      {metric.value === null ? (metric.reason === 'missing' ? '' : '—') : shown}
    </span>
  )
}

function Compare({ reports, basis }: { reports: readonly FinancialReport[]; basis: Basis }) {
  const { t } = useLingui()
  const [chosen, setChosen] = useState<readonly string[] | null>(null)
  const available = new Set(reports.map((report) => report.periodEnd))
  // 换了品种或口径后，选过的期不在了就回到默认（由数据推导，不在 effect 里改状态）。
  const kept = (chosen ?? []).filter((end) => available.has(end))
  const picked = kept.length >= COMPARE_MIN ? kept : defaultCompare(reports)
  const pickedReports = reports.filter((report) => picked.includes(report.periodEnd))
  const oldest = pickedReports.at(-1)
  const toggle = (end: string) => {
    const set = new Set(picked)
    if (set.has(end)) {
      if (set.size <= COMPARE_MIN) return
      set.delete(end)
    } else {
      if (set.size >= COMPARE_MAX) return
      set.add(end)
    }
    setChosen([...set])
  }
  return (
    <>
      <div className="kc-fin-picks" role="group" aria-label={t`选两到八期对比`}>
        {reports.map((report) => {
          const on = picked.includes(report.periodEnd)
          const locked = on ? picked.length <= COMPARE_MIN : picked.length >= COMPARE_MAX
          return (
            <button
              key={report.periodEnd}
              type="button"
              className="kc-fin-pick"
              aria-pressed={on}
              aria-disabled={locked || undefined}
              title={locked ? (on ? t`至少对比两期` : t`最多对比八期`) : undefined}
              data-period={report.periodEnd}
              onClick={() => toggle(report.periodEnd)}
            >
              {periodName(report)}
            </button>
          )
        })}
      </div>
      <div className="kc-fin-scroll" role="region" aria-label={t`报告期对比`} tabIndex={0}>
        <table className="kc-fin-table is-compare" data-basis={basis}>
          <thead>
            <tr>
              <th scope="col" className="kc-fin-item">
                {t`科目`}
              </th>
              {pickedReports.map((report) => (
                <PeriodHead key={report.periodEnd} report={report} />
              ))}
              <th scope="col" className="kc-fin-col is-delta is-delta-start">
                <span className="kc-fin-col-name">{t`差额`}</span>
                <span className="kc-fin-col-date">{oldest ? t`较 ${periodName(oldest)}` : ''}</span>
              </th>
              <th scope="col" className="kc-fin-col is-delta">
                <span className="kc-fin-col-name">{t`变化率`}</span>
                <span className="kc-fin-col-date">{oldest ? t`较 ${periodName(oldest)}` : ''}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {COMPARE_LINES.map((item) => (
              <CompareRow key={rowKey(item)} item={item} reports={reports} picked={pickedReports} />
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

const rowKey = (item: CompareLine) => (item.type === 'field' ? item.line.field : item.id)

function CompareRow({
  item,
  reports,
  picked,
}: {
  item: CompareLine
  reports: readonly FinancialReport[]
  picked: readonly FinancialReport[]
}) {
  const { t } = useLingui()
  const row = compareRow(reports, picked, item)
  const kind = item.type === 'field' ? item.line.kind : 'ratio'
  const scale = scaleOf(kind, [...row.values, row.diff])
  const label = item.type === 'field' ? item.line.label() : item.label()
  const text = (value: number, signed = false) =>
    kind === 'ratio' ? percentText(value, signed) : numberText(value, scale, { signed, kind })
  const diffText =
    row.diff === null
      ? '—'
      : kind === 'ratio'
        ? numberText(row.diff, { divisor: 0.01, unit: '' }, { signed: true })
        : text(row.diff, true)
  const diffTone = toneOfShown(row.diff, diffText)
  const rateText = row.rate?.value == null ? '' : percentText(row.rate.value, true)
  const rateTone = toneOfShown(row.rate?.value ?? null, rateText)
  return (
    <tr data-field={rowKey(item)} className={kind === 'ratio' ? 'is-ratio' : undefined}>
      <th scope="row" className="kc-fin-item">
        <span>{label}</span>
        <small>{kind === 'ratio' ? '%' : scale.unit}</small>
      </th>
      {row.values.map((value, index) => (
        <td key={picked[index].periodEnd} className="kc-fin-num">
          {value === null ? (
            <span className="kc-fin-dash" title={reasonText('missing')}>
              —
            </span>
          ) : (
            <span className="kc-fin-val">{text(value)}</span>
          )}
        </td>
      ))}
      <td className={`kc-fin-num is-delta is-delta-start${diffTone ? ` is-${diffTone}` : ''}`}>
        {row.diff === null ? (
          '—'
        ) : kind === 'ratio' ? (
          <span title={t`百分点`}>{t`${diffText} 个百分点`}</span>
        ) : (
          diffText
        )}
      </td>
      <td className={`kc-fin-num is-delta${rateTone ? ` is-${rateTone}` : ''}`}>
        {row.rate === null ? (
          <span className="kc-fin-dash" title={kind === 'ratio' ? t`比率看差额（百分点），不算变化率` : undefined}>
            —
          </span>
        ) : row.rate.value === null ? (
          <span className="kc-fin-dash" title={reasonText(row.rate.reason)}>
            —
          </span>
        ) : (
          rateText
        )}
      </td>
    </tr>
  )
}

function Notes({ data }: { data: FinancialsAt }) {
  const { t } = useLingui()
  const periods = data.pending.filter((item) => item.kind === 'period')
  const revisions = data.pending.filter((item) => item.kind === 'revision')
  if (periods.length === 0 && revisions.length === 0 && data.dropped === 0) return null
  return (
    <ul className="kc-fin-notes" data-testid="fin-notes">
      {periods.length > 0 && (
        <li data-kind="pending">
          {t`另有 ${periods.length} 期已在表里、还没到生效日（公告当天不算）：最早 ${periods[0].periodEnd} 期，${periods[0].announceDate} 公告`}
        </li>
      )}
      {revisions.map((item) => (
        <li key={`${item.periodEnd}${item.announceDate}`} data-kind="revision">
          {t`${item.periodEnd} 期的更正公告 ${item.announceDate} 发布，次日起换成更正版`}
        </li>
      ))}
      {data.dropped > 0 && (
        <li data-kind="dropped">{t`另有 ${data.dropped} 行认不出报告期（不是季末或缺公告日），没有画`}</li>
      )}
    </ul>
  )
}
