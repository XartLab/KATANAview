// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useId, useState, type ReactNode } from 'react'
import type { FinancialPeriod, StaleIssue, TableCheck } from '../../connections/sources/data-health'
import { datasetName } from '../../connections/sources/dataset-names'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { StatStrip, type StatItem } from '../../ui/StatStrip'
import { PanelState } from '../kit/PanelState'
import type { HealthTone } from './data-health-model'
import { CoverageRow, Criteria, RawTable } from './CoverageRow'
import {
  DAY_CHIPS,
  PERIOD_TONE,
  financialCell,
  lagCell,
  orderPeriods,
  splitMissing,
  staleTone,
  tableTone,
} from './coverage-model'
import type { CoverageState } from './use-coverage-health'
import { useCoverageText } from './use-coverage-text'

// 「数据 › 体检」的覆盖与停更（#2859，TSP X15）：单标的停更、单标的滞后（本机 vs 来源）、财务缺期、增强表（每日存档）的覆盖与停更。
// 判据在 @katanaview/market/data-coverage（口径见 #2859 评论），服务在 health-coverage.ts 拼好，这里画画像与几组清单，样子照上面日 K 体检的格子与问题行。
// 比 TSP（tools.py _check_data_coverage，只给助手一段文字）多的：按 A 股交易日历算落后、停牌与退市整理单列、每条能看判据原文与原始行、能在图上看；
// 来源缺的写「来源没有」，不当 0。只读（决策记录 0046）：不手改值、不留版本。

const VOLUME = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

type Props = {
  state: CoverageState
  instrument: string | null
  info: (ref: string) => { name: string | null; precision: number }
  onShow: (target: { instrument: string; date: string }) => void
  /** 存档表没有品种：在联动图表当前的品种上看那一天；没有品种是 null。 */
  chartSymbol: string | null
}

export function CoverageSection({ state, instrument, info, onShow, chartSymbol }: Props) {
  const { t, i18n } = useLingui()
  useDisplayZone()
  const text = useCoverageText()
  const idBase = useId()
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [allPeriods, setAllPeriods] = useState(false)
  const [allDays, setAllDays] = useState<ReadonlySet<string>>(new Set())
  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const coverage = state.coverage

  const head = (
    <header className="kc-coverage-head">
      <h3>{t`覆盖与停更`}</h3>
      {coverage && coverage.warehouse !== 'none' && (
        <span className="kc-data-muted">
          {t`日 K 参照 ${coverage.reference}：最近一个已定版的交易日（北京时间 15:30）`}
        </span>
      )}
      {state.running && <span className="kc-data-muted">{t`正在查…`}</span>}
      {state.failed && coverage && (
        <span className="kc-data-stale" role="alert">
          {t`读不到本机服务。停在 ${formatTime(coverage.at)}`}
        </span>
      )}
    </header>
  )

  if (!coverage)
    return (
      <section className="kc-coverage" aria-label={t`覆盖与停更`} aria-busy={state.running}>
        {head}
        {state.failed ? (
          <PanelState title={t`覆盖与停更读不到`}>
            <p>{t`本机服务没回覆盖与停更（没连上，或服务还是旧版）。上面的日 K 体检不受影响。`}</p>
          </PanelState>
        ) : (
          <p className="kc-coverage-note kc-data-muted">{instrument ? t`正在问来源…` : t`正在查…`}</p>
        )}
      </section>
    )
  if (coverage.warehouse === 'none') return null

  // 简称一列：清单里有一只查得到简称才占位（同上面的日 K 体检）
  // 服务回的简称（判退市整理用的那个，品种目录里读的）优先，界面连着的目录次之：两处不一样时，行上写的要跟判据对得上
  const issues = [...coverage.stale, ...coverage.excluded]
  const nameOf = (ref: string) => issues.find((issue) => issue.instrument === ref)?.name ?? info(ref).name
  const showName = [...issues.map((issue) => issue.instrument), ...(instrument ? [instrument] : [])].some(
    (ref) => nameOf(ref) !== null,
  )
  const lead = (ref: string) => (
    <>
      <span className="kc-health-instrument" title={ref}>
        {ref}
      </span>
      {showName && (
        <span className="kc-health-name" title={nameOf(ref) ?? undefined}>
          {nameOf(ref) ?? ''}
        </span>
      )}
    </>
  )
  // 选了品种、问过来源、来源这一段回了空：「不算停更」那条写「来源没有这一段」，不写「来源也停在这天」
  const sourceEmpty = coverage.lag?.state === 'checked' && coverage.lag.sourceLatest === null
  const groupId = (kind: string) => `${idBase}-${kind}`
  const jump = (kind: string) =>
    document.getElementById(groupId(kind))?.scrollIntoView({ block: 'start', behavior: 'auto' })

  const lag = lagCell(coverage.lag)
  const financial = financialCell(coverage.financials)
  const tables = coverage.tables
  const staleTables = tables?.items.filter((item) => item.stale).length ?? 0
  const stats: StatItem[] = [
    {
      id: 'market',
      label: t`全市场日 K 最新`,
      value: coverage.market.latest ?? '—',
      hint:
        coverage.market.latest === null
          ? t`仓库里还没有 A 股日 K`
          : coverage.market.behind > 0
            ? t`落后参照日 ${coverage.market.behind} 个交易日`
            : t`跟上了参照日`,
      tone: coverage.market.behind > 0 ? 'warn' : 'neutral',
      wide: true,
    },
    {
      id: 'stale',
      label: t`停更`,
      value: coverage.stale.length,
      hint: t`落后 ≥ 1 个交易日`,
      tone: coverage.stale.length > 0 ? 'warn' : 'muted',
      ...(coverage.stale.length > 0
        ? { onSelect: () => jump('stale'), ariaLabel: t`停更 ${coverage.stale.length}，跳到这一组` }
        : {}),
    },
    {
      id: 'excluded',
      label: t`不算停更`,
      value: coverage.excluded.length,
      hint: t`停牌、退市整理`,
      tone: 'muted',
      ...(coverage.excluded.length > 0
        ? { onSelect: () => jump('excluded'), ariaLabel: t`不算停更 ${coverage.excluded.length}，跳到这一组` }
        : {}),
    },
    {
      id: 'lag',
      label: t`滞后`,
      value: lag.kind === 'days' ? lag.behind : lag.kind === 'source-none' ? t`来源没有` : '—',
      hint:
        lag.kind === 'unchecked'
          ? t`选一个品种才查`
          : lag.kind === 'unavailable'
            ? t`查不了，见下面`
            : lag.kind === 'source-none'
              ? t`不当 0`
              : t`个交易日，落后来源`,
      tone: lag.kind === 'days' && lag.behind > 0 ? 'warn' : 'muted',
      // 读屏名盖掉格里的字：数与整句都写进去，不只念「滞后」（#3027 评审）
      ...(lag.kind !== 'unchecked'
        ? {
            onSelect: () => jump('lag'),
            ariaLabel:
              lag.kind === 'days'
                ? t`滞后：本机落后来源 ${lag.behind} 个交易日，跳到这一组`
                : lag.kind === 'source-none'
                  ? t`滞后：来源没有这一段，不当 0，跳到这一组`
                  : t`滞后：查不了，跳到这一组`,
          }
        : {}),
    },
    {
      id: 'financials',
      label: t`财务缺期`,
      value: financial.kind === 'count' ? financial.missing : financial.kind === 'source-none' ? t`来源没有` : '—',
      hint:
        financial.kind === 'unchecked'
          ? t`选一个品种才查`
          : financial.kind === 'not-stock'
            ? t`不是股票，没有报表`
            : financial.kind === 'unavailable'
              ? t`查不了，见下面`
              : financial.kind === 'source-none'
                ? t`不当 0`
                : t`逾期 ${financial.late} · 未到截止 ${financial.notDue}`,
      tone: financial.kind === 'count' && financial.missing > 0 ? 'danger' : 'muted',
      ...(financial.kind !== 'unchecked'
        ? {
            onSelect: () => jump('financials'),
            ariaLabel:
              financial.kind === 'count'
                ? t`财务缺期 ${financial.missing}：逾期 ${financial.late} · 未到截止 ${financial.notDue}，跳到这一组`
                : t`财务缺期，跳到这一组`,
          }
        : {}),
    },
    {
      id: 'tables',
      label: t`存档停更`,
      value: tables ? `${staleTables} / ${tables.items.length}` : '—',
      hint: tables ? t`每日存档` : t`没有每日存档`,
      tone: staleTables > 0 ? 'warn' : 'muted',
      ...(tables && tables.items.length > 0
        ? { onSelect: () => jump('tables'), ariaLabel: t`存档停更 ${staleTables}，跳到这一组` }
        : {}),
    },
  ]

  const rowCells = (issue: StaleIssue) => {
    const precision = info(issue.instrument).precision
    const row = issue.row
    const price = (value: number | undefined) => (value === undefined ? '—' : value.toFixed(precision))
    return [
      { key: 'date', label: t`日子`, value: issue.latest },
      { key: 'open', label: t`开盘价`, value: price(row?.open) },
      { key: 'high', label: t`最高价`, value: price(row?.high) },
      { key: 'low', label: t`最低价`, value: price(row?.low) },
      { key: 'close', label: t`收盘价`, value: price(row?.close) },
      { key: 'volume', label: t`成交量`, value: row ? VOLUME.format(row.volume) : '—' },
    ]
  }

  const staleRow = (issue: StaleIssue) => (
    <CoverageRow
      key={issue.id}
      id={issue.id}
      tone={staleTone(issue.state)}
      expanded={expanded.has(issue.id)}
      onToggle={() => toggle(issue.id)}
      lead={lead(issue.instrument)}
      date={issue.latest}
      badge={issue.state === 'stale' ? t`日 K` : text.staleState(issue.state, sourceEmpty)}
      summary={text.staleSummary(issue, sourceEmpty)}
      onShow={() => onShow({ instrument: issue.instrument, date: issue.latest })}
    >
      <RawTable caption={t`仓库里最后一根日 K`} cells={rowCells(issue)} />
      <Criteria
        title={issue.state === 'stale' ? t`命中的判据` : t`为什么不算停更`}
        items={[
          t`最后一根落后全市场最新（${coverage.market.latest ?? '—'}，本机所有 A 股日 K 里最晚的一天）${issue.behind} 个交易日；按 A 股休市日历数，落后 1 个就算（口径同 TSP 的单标的覆盖）`,
          ...(issue.state === 'delisting'
            ? [
                t`简称「${issue.name ?? '—'}」带退市标识：退市整理期，交易所在收尾，不算我们漏了（沪市上市规则 9.6.1：退市整理期简称前冠以「退市」）`,
              ]
            : []),
          ...(issue.state === 'halted'
            ? [t`最后一根是停牌行（零价，或零成交且开高低收相等），停牌期间不出新的日 K`]
            : []),
          ...(issue.state === 'source-same'
            ? [
                sourceEmpty
                  ? t`向来源问过：来源从这一天起回了空，多半停牌或退市`
                  : t`向来源问过：来源最新也停在这一天，多半停牌或退市`,
              ]
            : []),
        ]}
      />
      <p className="kc-data-muted">
        {issue.source === null ? t`来源：没记` : t`来源：${issue.source}`}
        {issue.state === 'stale' && ` · ${t`到「数据集」页对这个序列点「重新取」补上`}`}
      </p>
    </CoverageRow>
  )

  const group = (kind: string, tone: HealthTone, title: string, description: string, body: ReactNode) => (
    <section
      key={kind}
      id={groupId(kind)}
      className="kc-health-group"
      data-kind={kind}
      data-tone={tone}
      aria-label={title}
    >
      <header className="kc-health-group-head">
        <span className="kc-health-check" />
        <h4>{title}</h4>
        <span className="kc-data-muted">{description}</span>
      </header>
      {body}
    </section>
  )

  const lagCheck = coverage.lag
  const fin = coverage.financials
  const periodRow = (period: FinancialPeriod, listedOn: string | null, ref: string, source: string) => {
    const id = `period|${ref}|${period.periodEnd}`
    return (
      <CoverageRow
        key={id}
        id={id}
        tone={PERIOD_TONE[period.state]}
        expanded={expanded.has(id)}
        onToggle={() => toggle(id)}
        lead={<span className="kc-coverage-kind">{text.reportKind(period.kind)}</span>}
        date={period.periodEnd}
        badge={text.periodState(period.state)}
        summary={text.periodSummary(period, listedOn)}
        onShow={() => onShow({ instrument: ref, date: period.announceDate ?? period.due })}
      >
        <RawTable
          caption={t`这一期`}
          cells={[
            { key: 'periodEnd', label: t`报告期末`, value: period.periodEnd },
            { key: 'kind', label: t`类型`, value: text.reportKind(period.kind) },
            { key: 'due', label: t`法定截止`, value: period.due },
            {
              key: 'announce',
              label: t`首次公告`,
              value: period.announceDate ?? '—',
              ...(period.announceDate === null
                ? {
                    missing:
                      period.state === 'present'
                        ? t`来源没给公告日`
                        : period.state === 'not-due'
                          ? t`还没公告`
                          : t`来源没有这一期`,
                  }
                : {}),
            },
          ]}
        />
        <Criteria
          title={t`判据`}
          items={[
            t`按公告日：截止日已过（截止日当天还能公告，不算）、报告期末不早于上市日、来源里没有这一期已公开的版本，才算缺`,
            t`截止日：年报次年 4/30、半年报 8/31（《证券法》第七十九条）；一季报 4/30、三季报 10/31（交易所上市规则，沪市 5.2.2）`,
            ...(period.state === 'late' ? [t`有这一期，但首次公告晚于截止日：逾期披露，不算缺`] : []),
          ]}
        />
        <p className="kc-data-muted">{t`来源：${source}`}</p>
      </CoverageRow>
    )
  }

  const tableRow = (table: TableCheck) => {
    const id = `table|${table.key}`
    const { recoverable, lost } = splitMissing(table.missing)
    const showAll = allDays.has(table.key)
    const summary = [
      table.coverage === null
        ? t`一天都没存`
        : table.stale
          ? t`停在 ${table.coverage.to}，落后 ${table.behind} 个交易日`
          : t`跟上了`,
      table.missing.length > 0
        ? lost.length > 0
          ? t`缺 ${table.missing.length} 天（${lost.length} 天上游已不留）`
          : t`缺 ${table.missing.length} 天`
        : null,
    ]
      .filter(Boolean)
      .join(' · ')
    const days = (list: string[]) => (showAll ? list : list.slice(0, DAY_CHIPS))
    const shownCount = days(recoverable).length + days(lost).length
    return (
      <CoverageRow
        key={id}
        id={id}
        tone={tableTone(table)}
        expanded={expanded.has(id)}
        onToggle={() => toggle(id)}
        lead={
          // 窄格里名字会截断：悬停写全名加编号（原来只写编号，英文「Dragon-tige…」看不全）
          <span className="kc-coverage-table" title={`${datasetName(i18n, table.key)} · ${table.key}`}>
            {datasetName(i18n, table.key)}
          </span>
        }
        date={table.coverage ? `${table.coverage.from} ~ ${table.coverage.to}` : null}
        badge={table.coverage ? t`${table.coverage.days} 天` : t`空`}
        summary={summary}
        {...(chartSymbol && table.coverage
          ? { onShow: () => onShow({ instrument: chartSymbol, date: table.coverage!.to }) }
          : {})}
      >
        <Criteria
          title={t`判据`}
          items={[
            t`应有的日子：从最早存的那天到最近一个已定的交易日（${table.reference}，这张表北京时间 ${table.publishedAt} 以后才公布、才存）的 A 股交易日`,
            t`停更：最晚一天落后 ≥ 1 个交易日。上游只留约 30 个自然日（${tables!.keepFrom} 以前的补不回来）；服务开着会每分钟补保留期里缺的`,
          ]}
        />
        {recoverable.length > 0 && (
          <div className="kc-coverage-days">
            <h5>{t`缺的日子（还在上游保留期里，服务会补）`}</h5>
            <p>
              {days(recoverable).map((day) => (
                <span key={day}>{day}</span>
              ))}
            </p>
          </div>
        )}
        {lost.length > 0 && (
          <div className="kc-coverage-days" data-lost="">
            <h5>{t`缺的日子（上游已不留，补不回来）`}</h5>
            <p>
              {days(lost).map((day) => (
                <span key={day}>{day}</span>
              ))}
            </p>
          </div>
        )}
        {shownCount < table.missing.length && (
          <p className="kc-data-muted">
            {t`列了 ${shownCount} 天，另有 ${table.missing.length - shownCount} 天。`}{' '}
            <Button size="sm" onClick={() => setAllDays((prev) => new Set([...prev, table.key]))}>
              {t`全部列出`}
            </Button>
          </p>
        )}
        {!chartSymbol && <p className="kc-data-muted">{t`存档表没有品种：联动的图表选了品种，才能在图上看那一天`}</p>}
      </CoverageRow>
    )
  }

  return (
    <section className="kc-coverage" aria-label={t`覆盖与停更`} aria-busy={state.running}>
      {head}
      <StatStrip items={stats} label={t`覆盖与停更画像`} />
      {instrument === null && (
        <p className="kc-coverage-note kc-data-muted">
          {t`滞后与财务缺期要问来源，在上面选一个品种才查（全市场逐只问，来源限频要一个多小时）。`}
        </p>
      )}
      {coverage.stale.length > 0 &&
        group(
          'stale',
          'warn',
          t`停更`,
          t`最后一根日 K 落后全市场最新交易日至少 1 个交易日`,
          <ul className="kc-health-list">{coverage.stale.map(staleRow)}</ul>,
        )}
      {coverage.excluded.length > 0 &&
        group(
          'excluded',
          'neutral',
          t`不算停更`,
          t`停牌中、退市整理期、来源也停在这天：不是我们漏了，单列在这里`,
          <ul className="kc-health-list">{coverage.excluded.map(staleRow)}</ul>,
        )}
      {lagCheck &&
        instrument &&
        group(
          'lag',
          lagCheck.state === 'checked' && lagCheck.behind > 0 ? 'warn' : 'neutral',
          t`滞后（本机比来源）`,
          t`向这个序列原来的来源取本机最后一根以后的日 K，只认已定版的日子`,
          <ul className="kc-health-list">
            <CoverageRow
              id={`lag|${instrument}`}
              tone={lagCheck.state === 'checked' && lagCheck.behind > 0 ? 'warn' : 'neutral'}
              expanded={expanded.has('lag')}
              onToggle={() => toggle('lag')}
              lead={lead(instrument)}
              date={lagCheck.state === 'checked' ? lagCheck.local : null}
              badge={lagCheck.state === 'checked' ? t`日 K` : t`没查成`}
              summary={text.lagSummary(lagCheck)}
              {...(lagCheck.state === 'checked'
                ? { onShow: () => onShow({ instrument, date: lagCheck.sourceLatest ?? lagCheck.local }) }
                : {})}
            >
              {lagCheck.state === 'checked' && (
                <RawTable
                  caption={t`比的几样`}
                  cells={[
                    { key: 'local', label: t`本机最新`, value: lagCheck.local },
                    {
                      key: 'source',
                      label: t`来源最新`,
                      value: lagCheck.sourceLatest ?? t`来源没有`,
                    },
                    { key: 'reference', label: t`参照日`, value: coverage.reference },
                    { key: 'behind', label: t`落后`, value: t`${lagCheck.behind} 个交易日` },
                  ]}
                />
              )}
              <Criteria
                title={t`判据`}
                items={[
                  t`向来源取 ${lagCheck.state === 'checked' ? lagCheck.from : '—'} 到现在的日 K；来源最新只认已定版的日子（不晚于 ${coverage.reference}），今天还在走的那根不算`,
                  t`落后天数按 A 股交易日数；来源回空写「来源没有」，不当 0`,
                ]}
              />
              <p className="kc-data-muted">
                {'source' in lagCheck && lagCheck.source ? t`来源：${lagCheck.source}` : t`来源：没记`}
              </p>
            </CoverageRow>
          </ul>,
        )}
      {fin &&
        instrument &&
        (fin.state === 'checked'
          ? (() => {
              const { flagged, present } = orderPeriods(fin.scan.periods)
              const shown = allPeriods ? [...flagged, ...present] : flagged
              return group(
                'financials',
                fin.scan.counts.missing > 0 ? 'danger' : fin.scan.counts.late > 0 ? 'warn' : 'neutral',
                t`财务缺期`,
                fin.scan.start === null
                  ? t`来源里没有可查的报告期`
                  : fin.scan.start.from === 'listing'
                    ? t`从上市后第一期（${fin.scan.start.periodEnd}）查起，按公告日与法定截止日`
                    : t`从来源最早的一期（${fin.scan.start.periodEnd}）查起：上市日不知道，更早的该不该有不知道`,
                <>
                  {shown.length > 0 && (
                    <ul className="kc-health-list">
                      {shown.map((period) => periodRow(period, fin.listedOn, instrument, fin.source))}
                    </ul>
                  )}
                  <p className="kc-health-more kc-data-muted">
                    {flagged.length === 0 && t`查过的 ${present.length} 期都齐。`}
                    {present.length > 0 && !allPeriods && (
                      <Button size="sm" onClick={() => setAllPeriods(true)}>
                        {t`显示齐的 ${present.length} 期`}
                      </Button>
                    )}
                  </p>
                </>,
              )
            })()
          : group(
              'financials',
              'neutral',
              t`财务缺期`,
              fin.state === 'not-stock'
                ? t`不是股票（ETF、指数没有财务报表），不查`
                : fin.state === 'empty'
                  ? t`来源 ${fin.source} 回了空表：没有这只票的报表，不当成 0 期缺`
                  : fin.state === 'no-source'
                    ? t`这个品种的来源不给财务报表（cn.financials），查不了`
                    : t`来源 ${fin.source} 取不到：${fin.reason}`,
              null,
            ))}
      {tables === null ? (
        <p className="kc-coverage-note kc-data-muted">
          {t`没有每日存档（服务没给数据目录，或还没存过）：增强表的覆盖查不了。`}
        </p>
      ) : tables.items.length === 0 ? (
        <p className="kc-coverage-note kc-data-muted">
          {t`每日存档里还没有按交易日存的 cn.* 表（服务开着、收盘 15:05 以后才存）。`}
        </p>
      ) : (
        group(
          'tables',
          // 组头的点跟行一样：有一张停更或缺几天就是 warn（同财务一组取行里最重的）
          tables.items.some((item) => tableTone(item) === 'warn') ? 'warn' : 'neutral',
          t`增强表（每日存档）`,
          t`本机按交易日存下的 cn.* 表：覆盖到哪天、缺哪几天、停更没有`,
          <ul className="kc-health-list">{tables.items.map(tableRow)}</ul>,
        )
      )}
    </section>
  )
}
