// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid, DataGridHostProvider, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { FEATURE_UNIT, type MinuteFeature } from '@katanaview/market/cn-minute-features'
import { MINUTE_OPS, REPLAY_LIMITS, type MinuteOp } from '@katanaview/market/cn-minute-replay'
import { MINUTE_FEATURE_IDS } from '@katanaview/market/wire/cn/minute-signals'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import { Button } from '../../ui/Button'
import { DateTimeInput } from '../../ui/DateTimeInput'
import { NumberInput } from '../../ui/NumberInput'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { useGridCountTexts } from '../../ui/grid-texts'
import {
  basisParts,
  coverageTally,
  DEFAULT_CONDITIONS,
  earliestOf,
  rangeProblem,
  readingText,
  tradingDaysBack,
  type ReplayDayView,
  type ReplayParams,
  type ReplayTriggerView,
  type ReplayView,
} from '../minute-signals-model'
import { useTableDensity } from './density'
import { useMinuteLabels, type MinuteLabels } from './minute-labels'

// 「分钟信号 · 回放」页（#3043，TSP G04）：上面一行条件（特征、比较方式、阈值）、一行标的（自选列表或手填代码）与区间，点「回放」取一次；
// 下面一行小结（触发几次、几只触发、覆盖几只 × 日、数据回看到哪天），触发列表（时刻、标的、读数、前一根、依据），点一行联动品种并让图表跳到那一分钟；
// 没触发的标的单列写原因；覆盖按标的 × 日一格一格画（算了、有问题、停牌、超出回看范围、出错），格里写这一天触发几次；能导出 CSV（整张原表）。
// 比 TSP 多的：依据写清阈值、这一根、前一根；没触发写原因；缺的分钟、停牌、半天市各自标出来，不当零量。

export type ReplayStatus =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'done'; view: ReplayView }
  | { status: 'error'; message: string }
  | { status: 'missing' }

export type MinuteReplayProps = {
  params: ReplayParams
  onParams: (next: ReplayParams) => void
  /** 面板跟的自选列表里的 A 股。 */
  watchlist: readonly string[]
  /** 手填的代码解析出来的品种与认不出的。 */
  manual: { symbols: readonly string[]; bad: readonly string[]; dropped: number }
  today: string
  run: ReplayStatus
  onRun: () => void
  onExport: () => void
  onPick: (trigger: ReplayTriggerView) => void
  selected: string | null
}

/** 触发表的列宽（px）：时刻「12-22 10:31」约 72px，标的「贵州茅台 600519」约 120px，读数「+10.00%」约 56px，依据「上穿 +10.00%」约 96px。推导。 */
const WIDTH = { time: 88, symbol: 150, value: 76, basis: 112, basisMarked: 216 } as const

/**
 * 依据格只写判定关系本身（「≥ 3.00×」「上穿 3.00×」）：读数与前一根已经各有一列，不再写一遍（评审 2026-12-24）。
 * 带读数的完整一句放进行的悬停与 CSV（basisSentence）。
 */
function Basis({ view, labels }: { view: ReplayView; labels: MinuteLabels }) {
  const threshold = readingText(view.feature, view.threshold)
  const cross = view.op === 'crossUp' || view.op === 'crossDown'
  const sign = { gt: '>', gte: '≥', lt: '<', lte: '≤', crossUp: '', crossDown: '' }[view.op]
  return (
    <span className="kc-ms-basis">
      {cross ? labels.op[view.op] : sign} <i>{threshold}</i>
    </span>
  )
}

function Coverage({ view, labels }: { view: ReplayView; labels: MinuteLabels }) {
  const { t } = useLingui()
  const bySymbol = new Map<string, Map<string, ReplayDayView>>()
  for (const day of view.days) {
    const row = bySymbol.get(day.symbol) ?? new Map<string, ReplayDayView>()
    row.set(day.date, day)
    bySymbol.set(day.symbol, row)
  }
  const kind = (day: ReplayDayView | undefined) =>
    !day ? 'none' : day.status !== 'ok' ? day.status : day.hits > 0 ? 'hit' : day.issues.length > 0 ? 'flagged' : 'ok'
  const title = (symbol: string, date: string, day: ReplayDayView | undefined) => {
    if (!day) return `${symbol} ${date}`
    const issues = day.issues
      .map((issue) => labels.issue[issue] ?? issue)
      .join(t({ message: '、', context: '列举的分隔' }))
    const counts =
      day.expected !== null && day.present !== null
        ? day.missing
          ? t`${day.present}/${day.expected} 分钟，缺 ${day.missing}（自 ${day.firstMissing ?? '—'}）`
          : t`${day.present}/${day.expected} 分钟`
        : ''
    const upTo = day.upTo ? t`，盘中算到 ${day.upTo}` : ''
    return [
      `${symbol} ${date}`,
      labels.status[day.status],
      counts + upTo,
      issues,
      day.hits > 0 ? t`触发 ${day.hits} 次` : '',
    ]
      .filter(Boolean)
      .join(' · ')
  }
  const names = new Map(view.symbols.map((one) => [one.symbol, one.name]))
  return (
    <section className="kc-ms-cover" aria-label={t`覆盖：标的 × 日`}>
      <h4 className="kc-ms-h">
        {t`覆盖`}
        <span className="kc-ms-legend">
          {(
            [
              ['hit', t`有触发`],
              ['ok', t`已算`],
              ['flagged', t`有问题`],
              ['suspended', t`停牌或不能算`],
              ['outOfRange', t`超出回看范围`],
              ['error', t`取数出错`],
            ] as const
          ).map(([look, text]) => (
            <span key={look}>
              <i className={`is-${look}`} />
              {text}
            </span>
          ))}
        </span>
      </h4>
      <div className="kc-ms-cover-scroll">
        <table className="kc-ms-cover-grid">
          <thead>
            <tr>
              <th scope="col" className="kc-ms-cover-name">
                {t`标的`}
              </th>
              {view.dates.map((date) => (
                <th key={date} scope="col" title={date}>
                  {date.slice(8)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...bySymbol.entries()].map(([symbol, days]) => (
              <tr key={symbol}>
                <th scope="row" className="kc-ms-cover-name" title={symbol}>
                  {names.get(symbol) ?? symbol}
                </th>
                {view.dates.map((date) => {
                  const day = days.get(date)
                  const look = kind(day)
                  return (
                    <td
                      key={date}
                      className={`is-${look === 'unusable' || look === 'undecidable' ? 'suspended' : look}`}
                      title={title(symbol, date, day)}
                    >
                      {day && day.hits > 0 ? day.hits : ''}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export function MinuteReplayView(props: MinuteReplayProps) {
  const { t } = useLingui()
  const labels = useMinuteLabels()
  const density = useTableDensity()
  const texts = useGridCountTexts()
  const { params } = props
  const [showAllMissed, setShowAllMissed] = useState(false)
  // 阈值框的单位：比例写 %，放量比写「倍」（写 × 会被看成清空按钮，第一轮截图），价不写。
  const unit = { ratio: '%', multiple: t({ message: '倍', context: '阈值的单位' }), price: '' }[
    FEATURE_UNIT[params.feature]
  ]
  const symbols = params.universe === 'watchlist' ? props.watchlist : props.manual.symbols
  const range = rangeProblem(params.start, params.end)
  const blocked =
    symbols.length === 0
      ? params.universe === 'watchlist'
        ? t`这个面板跟的自选列表里没有 A 股。`
        : t`先填代码（600519、000001.XSHE、sh688981 都认）。`
      : range === 'order'
        ? t`起始日晚于结束日。`
        : range === 'tooLong'
          ? t`区间最长 ${REPLAY_LIMITS.days} 天（TSP 同样的上限）。`
          : null
  const set = (patch: Partial<ReplayParams>) => props.onParams({ ...params, ...patch })
  const done = props.run.status === 'done' ? props.run.view : null
  /** 带读数的完整一句（行的悬停与 CSV）：上穿写「前一根 a ≤ 阈值 < 这一根 b」，比较写「这一根 b ≥ 阈值（前一根 a）」。 */
  const basisSentence = (view: ReplayView, trigger: ReplayTriggerView): string => {
    const sentence = plainBasis(view, trigger)
    return trigger.closeOnly ? t`${sentence}（只有每分钟收盘价）` : sentence
  }
  const plainBasis = (view: ReplayView, trigger: ReplayTriggerView): string => {
    const parts = basisParts(view.op, view.threshold, trigger.value, trigger.prev)
    const prev = readingText(view.feature, parts.prev)
    const value = readingText(view.feature, parts.value)
    const threshold = readingText(view.feature, parts.threshold)
    if (parts.kind === 'cross') {
      const [before, after] = parts.sign
      return t`前一根 ${prev} ${before} ${threshold} ${after} 这一根 ${value}`
    }
    const sign = parts.sign
    return t`这一根 ${value} ${sign} ${threshold}（前一根 ${prev}）`
  }

  /* oxlint-disable react-hooks/exhaustive-deps -- 列随语言与这次回放的条件变 */
  const columns = useMemo((): GridColumn<ReplayTriggerView>[] => {
    if (!done) return []
    return [
      {
        id: 'time',
        type: 'text',
        priority: 1,
        compact: true,
        rowHeader: true,
        text: (row) => `${row.date.slice(5)} ${row.clock}`,
        sort: (row) => row.time,
        csv: (row) => `${row.date} ${row.clock}`,
      },
      {
        id: 'symbol',
        type: 'custom',
        priority: 1,
        compact: true,
        text: (row) => `${row.name ?? ''} ${row.symbol}`.trim(),
        sort: (row) => row.symbol,
        cell: (row) => (
          <span className="kc-ms-sym">
            <b>{row.name ?? row.symbol.slice(0, 6)}</b>
            <code>{row.symbol.slice(0, 6)}</code>
          </span>
        ),
      },
      {
        id: 'value',
        type: 'number',
        priority: 2,
        text: (row) => readingText(done.feature, row.value),
        sort: (row) => row.value ?? undefined,
      },
      {
        id: 'prev',
        type: 'number',
        priority: 4,
        text: (row) => readingText(done.feature, row.prev),
        sort: (row) => row.prev ?? undefined,
        tone: () => 'muted',
      },
      {
        id: 'basis',
        type: 'custom',
        // 最先收的一列（窄格放不下时先收依据，读数与前一根还在）。
        priority: 5,
        text: (row) => basisSentence(done, row),
        title: (row) => basisSentence(done, row),
        csv: (row) => basisSentence(done, row),
        cell: (row) => (
          <>
            <Basis view={done} labels={labels} />
            {row.closeOnly && <em className="kc-ms-close-only">{t`只有每分钟收盘价`}</em>}
          </>
        ),
      },
    ]
  }, [t, done])
  /* oxlint-enable react-hooks/exhaustive-deps */

  const layout: GridColumnLayout[] = [
    { id: 'time', label: t`时刻`, width: WIDTH.time, visible: true, fixed: true, align: 'start' },
    { id: 'symbol', label: t`标的`, width: WIDTH.symbol, visible: true, align: 'start' },
    { id: 'value', label: t`读数`, width: WIDTH.value, visible: true, align: 'end' },
    { id: 'prev', label: t`前一根`, width: WIDTH.value, visible: true, align: 'end' },
    {
      id: 'basis',
      label: t`依据`,
      width: done?.triggers.some((one) => one.closeOnly) ? WIDTH.basisMarked : WIDTH.basis,
      visible: true,
      align: 'start',
    },
  ]

  const quick = (count: number) => set({ start: tradingDaysBack(props.today, count), end: props.today })
  const tally = done ? coverageTally(done) : null
  const earliest = done ? earliestOf(done.symbols) : null
  const missed = done ? done.symbols.filter((one) => one.hits === 0) : []
  const hitSymbols = done ? done.symbols.filter((one) => one.hits > 0).length : 0
  const MISSED_SHOWN = 12
  const failed = done ? done.symbols.filter((one) => one.error !== null) : []
  const failedReason = failed[0]?.error ?? ''
  const closeOnlyHits = done ? done.triggers.filter((one) => one.closeOnly).length : 0

  return (
    <div className="kc-ms-replay">
      <form
        className="kc-ms-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!blocked) props.onRun()
        }}
      >
        <div className="kc-ms-field">
          <span className="kc-ms-label">{t({ message: '条件', context: '分钟信号回放的表单' })}</span>
          <div className="kc-ms-controls">
            <Select
              label={t`特征`}
              width={156}
              value={params.feature}
              options={MINUTE_FEATURE_IDS.map((feature) => [feature, labels.feature[feature]] as const)}
              onValue={(value) => {
                const feature = value as MinuteFeature
                set({ feature, ...DEFAULT_CONDITIONS[feature] })
              }}
            />
            <Select
              label={t`比较`}
              width={88}
              value={params.op}
              options={MINUTE_OPS.map((op) => [op, labels.op[op]] as const)}
              onValue={(value) => set({ op: value as MinuteOp })}
            />
            <NumberInput
              label={t`阈值`}
              size="sm"
              width={96}
              value={params.threshold}
              step={
                FEATURE_UNIT[params.feature] === 'multiple'
                  ? 0.5
                  : FEATURE_UNIT[params.feature] === 'ratio'
                    ? 0.5
                    : 0.01
              }
              {...(unit ? { unit } : {})}
              onValue={(value) => set({ threshold: value })}
            />
          </div>
        </div>
        <div className="kc-ms-field">
          <span className="kc-ms-label">{t`标的`}</span>
          <div className="kc-ms-controls">
            <Segmented
              size="sm"
              label={t`标的从哪来`}
              value={params.universe}
              options={[
                ['watchlist', t`自选 · ${props.watchlist.length} 只`],
                ['manual', t`手填`],
              ]}
              onValue={(value) => set({ universe: value === 'manual' ? 'manual' : 'watchlist' })}
            />
            {params.universe === 'manual' && (
              <TextInput
                size="sm"
                className="kc-ms-codes"
                aria-label={t`代码，空格或逗号隔开`}
                placeholder={t`600519 000001 sh688981…`}
                value={params.codes}
                onChange={(event) => set({ codes: event.target.value })}
              />
            )}
            {params.universe === 'manual' && props.manual.symbols.length > 0 && (
              <span className="kc-ms-hint">{t`${props.manual.symbols.length} 只`}</span>
            )}
            {params.universe === 'manual' && props.manual.bad.length > 0 && (
              <span className="kc-ms-hint is-warn">{t`认不出：${props.manual.bad.slice(0, 3).join(t({ message: '、', context: '列举的分隔' }))}`}</span>
            )}
            {props.manual.dropped > 0 && params.universe === 'manual' && (
              <span className="kc-ms-hint is-warn">
                {t`最多 ${REPLAY_LIMITS.symbols} 只，另有 ${props.manual.dropped} 只没进`}
              </span>
            )}
          </div>
        </div>
        <div className="kc-ms-field">
          <span className="kc-ms-label">{t`区间`}</span>
          <div className="kc-ms-controls">
            <DateTimeInput
              label={t`起始`}
              size="sm"
              date={params.start}
              onDate={(start) => set({ start })}
              max={props.today}
            />
            <span className="kc-ms-dash">–</span>
            <DateTimeInput
              label={t`结束`}
              size="sm"
              date={params.end}
              onDate={(end) => set({ end })}
              max={props.today}
            />
            <Segmented
              size="sm"
              label={t`快速选区间`}
              value={null}
              options={[
                ['5', t`5 日`],
                ['20', t`20 日`],
                ['40', t`40 日`],
              ]}
              onValue={(value) => quick(Number(value))}
            />
            <span className="kc-ms-spacer" />
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={blocked !== null}
              pending={props.run.status === 'running'}
            >
              {t`回放`}
            </Button>
            <Button type="button" size="sm" disabled={!done} onClick={props.onExport}>
              {t`导出 CSV`}
            </Button>
          </div>
        </div>
        {blocked && <p className="kc-ms-hint is-warn">{blocked}</p>}
      </form>

      {props.run.status === 'idle' && (
        <p className="kc-ms-empty">
          {t`选好条件、标的与区间，点「回放」：用历史分钟 K 重放这个条件在哪几分钟触发（条件由不成立变成立的那一根，当天第一根不算）。`}
        </p>
      )}
      {props.run.status === 'running' && (
        <p className="kc-ms-empty">{t`正在取 ${plural(symbols.length, { other: '# 只' })}的分钟 K 并重放…`}</p>
      )}
      {props.run.status === 'missing' && (
        <p className="kc-ms-empty is-error">{t`没有连接提供「分钟信号回放」（cn.minuteReplay）：连上 A 股公开数据或模拟行情。`}</p>
      )}
      {props.run.status === 'error' && <p className="kc-ms-empty is-error">{props.run.message}</p>}

      {done && tally && (
        <>
          <p className="kc-ms-summary">
            <span>
              {t`${labels.feature[done.feature]} ${labels.op[done.op]} ${readingText(done.feature, done.threshold)}`}
            </span>
            <span className="kc-ms-stat">
              {t({ message: '触发', context: '分钟信号回放的小结' })} <b>{done.triggers.length}</b>
              {closeOnlyHits > 0 && <em>{t`（其中 ${closeOnlyHits} 次只有每分钟收盘价）`}</em>}
            </span>
            <span className="kc-ms-stat">
              {t`触发的标的`} <b>{hitSymbols}</b>/{done.symbols.length}
            </span>
            <span className="kc-ms-stat" title={t`算了的只 × 日 / 区间里全部的只 × 日；有问题的照算并标出`}>
              {t`覆盖`} <b>{tally.ok}</b>/{tally.total}
              {tally.flagged > 0 && <em>{t`（${tally.flagged} 有问题）`}</em>}
              {tally.undecidable > 0 && <em>{t`（${tally.undecidable} 判断不了）`}</em>}
            </span>
            <span className="kc-ms-stat">
              {t`开高低齐全`} <b>{tally.full}</b>
            </span>
            <span className="kc-ms-stat">
              {t`只有每分钟收盘价`} <b>{tally.closeOnly}</b>
            </span>
            {failed.length > 0 && (
              <span className="kc-ms-stat">{t`${failed.length} 只有数据没取到：${failedReason}`}</span>
            )}
            {(done.feature === 'limitUpDist' || done.feature === 'limitDownDist') && (
              <span className="kc-ms-stat">{t`涨跌停按现在的名字算`}</span>
            )}
            <span className="kc-ms-lookback">
              {earliest
                ? t`回看到 ${earliest}：数据源只给最近几个交易日的分钟 K，更早的标「超出回看范围」`
                : t`区间里没有分钟数据`}
            </span>
          </p>
          <div className="kc-ms-result">
            <div className="kc-ms-result-main">
              {done.triggers.length > 0 ? (
                <DataGridHostProvider value={{ texts }}>
                  <DataGrid<ReplayTriggerView>
                    columns={columns}
                    layout={layout}
                    rows={done.triggers}
                    rowId={(row) => row.key}
                    label={t`触发列表`}
                    presorted
                    density={density}
                    collapseColumns
                    onOpen={props.onPick}
                    rowState={{ isOpened: (row) => row.key === props.selected }}
                    rowProps={(row) => ({ title: basisSentence(done, row) })}
                    stretch
                    classNames={{ root: 'kc-an-grid kc-ms-grid kc-ms-triggers' }}
                  />
                </DataGridHostProvider>
              ) : (
                <p className="kc-ms-empty">{t`区间里一次都没触发。`}</p>
              )}
            </div>
            <div className="kc-ms-result-side">
              {missed.length > 0 && (
                <section className="kc-ms-missed" aria-label={t`没触发的标的`}>
                  <h4 className="kc-ms-h">{t`没触发 · ${missed.length} 只`}</h4>
                  <ul>
                    {(showAllMissed ? missed : missed.slice(0, MISSED_SHOWN)).map((one) => (
                      <li key={one.symbol} title={one.error ?? undefined}>
                        <span className="kc-ms-sym">
                          <b>{one.name ?? one.symbol.slice(0, 6)}</b>
                          <code>{one.symbol.slice(0, 6)}</code>
                        </span>
                        <span className={`kc-ms-reason is-${one.reason ?? 'notMet'}`}>
                          {one.reason ? labels.reason[one.reason] : '—'}
                          {one.error ? t`：${one.error}` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {missed.length > MISSED_SHOWN && (
                    <Button type="button" variant="link" size="sm" onClick={() => setShowAllMissed(!showAllMissed)}>
                      {showAllMissed ? t`收起` : t`另有 ${missed.length - MISSED_SHOWN} 只`}
                    </Button>
                  )}
                </section>
              )}
              <Coverage view={done} labels={labels} />
            </div>
          </div>
        </>
      )}
    </div>
  )
}
