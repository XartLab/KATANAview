// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid } from '@katana-ui/react/blocks'
import { ParamSurfaceHeatmap } from '@katana-ui/react/quant'
import { MIN_SAMPLE_HELD_DAYS, MIN_SAMPLE_TRADES } from '@katanaview/market/backtest-stats'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { BatchProgress } from '../../ui/BatchProgress'
import { Button } from '../../ui/Button'
import { ListTable, type ListColumn } from '../kit/table/ListTable'
import { percent, ratio, signed } from '../kit/number-text'
import {
  best,
  carriedOver,
  isGood,
  objectiveValue,
  outcome,
  rank,
  surroundings,
  tooFew,
  type GoodRow,
  type NumericInput,
  type Objective,
} from './optimize-model'
import type { OptimizeJob } from './optimize-store'
import { useDuration, useInputName, useObjectiveNames } from './use-optimize-labels'

// 参数优化的结果（#1105，决策记录 0065）：进度、最好的一组与提醒、热力图、结果表。挑选只看样本内，样本外只给人核对。

const DAY = 86_400_000

const noLimit = (value: number | null) => value === Number.POSITIVE_INFINITY
/** 热力图一格的值：笔数太少、算不出来的留空；没有上限的画不出深浅，也留空，图下写明。 */
const shade = (row: GoodRow, objective: Objective) => {
  const value = tooFew(row) ? null : objectiveValue(row.inSample, objective)
  return noLimit(value) ? null : value
}

/** 目标值的写法；没有上限的（Infinity）写明是没有亏损还是没有回撤，不写成「—」。 */
function useObjectiveText() {
  const { t } = useLingui()
  return (objective: Objective, value: number | null) =>
    noLimit(value)
      ? objective === 'profitFactor'
        ? t`没有亏损`
        : t`没有回撤`
      : objective === 'profit' || objective === 'drawdown'
        ? percent(value)
        : ratio(value)
}

export function OptimizeResults({
  job,
  changed,
  chartBars,
  tried,
  objective,
  picked,
  inputs,
  comboText,
  onCancel,
  onPick,
  onOpen,
  apply,
  proof,
}: {
  job: OptimizeJob
  /** 图上现在的设置、行情跟开始优化时是不是不一样了。 */
  changed: { settings: boolean; bars: boolean }
  chartBars: number
  tried: number
  objective: Objective
  picked: number | null
  inputs: readonly NumericInput[]
  comboText: (combo: readonly number[]) => string
  onCancel: () => void
  onPick: (at: number) => void
  onOpen: (at: number) => void
  apply: (combo: readonly number[]) => ReactNode
  /** 第几组的「换一段再验」：按钮，和跑完的对比。 */
  proof: (at: number) => { button: ReactNode; view: ReactNode }
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const grid = useMemo(() => job.rows.filter((row) => row.index < job.total), [job.rows, job.total])
  const ranked = useMemo(() => rank(grid, objective), [grid, objective])
  const top = best(ranked, objective)
  const chosen = ranked.find((row) => row.index === picked) ?? top
  const baseline = job.rows.filter(isGood).find((row) => row.index === job.baseline) ?? null
  const failed = grid.flatMap((row) => (isGood(row) ? [] : [row.error]))
  const running = job.state === 'running'
  const { bars } = job.request
  const from = formatDateTime(bars[0]!.time, zone)
  const to = formatDateTime(bars.at(-1)!.time, zone)
  return (
    <>
      <Progress job={job} done={grid.length} onCancel={onCancel} />
      <p className="kc-backtest-note" data-testid="optimize-span">
        {t`用 ${from}–${to}，共 ${bars.length} 根。`}
        {changed.bars && t`图上现为 ${chartBars} 根，新的未计入。`}
      </p>
      {job.dropped && (
        <p className="kc-backtest-note" role="status" data-testid="optimize-funding">
          {job.dropped.from === 'start'
            ? t`部分组缺资金费史，本批全段不计；与图上会差一点。`
            : t`部分组样本外缺资金费史，本批样本外和整段不计。`}
        </p>
      )}
      {changed.settings && !running && (
        <p className="kc-backtest-note" role="status">
          {t`设置已改，下面是旧结果。重新优化才对得上。`}
        </p>
      )}
      {failed.length > 0 && <p className="kc-backtest-note">{t`${failed.length} 组没跑成：${failed[0]}`}</p>}
      {!running && grid.length > failed.length && !chosen && (
        <p className="kc-backtest-note">{t`没有一组算得出这个目标，换一个目标试试。`}</p>
      )}
      {!running && chosen && top && (
        <>
          <Chosen
            job={job}
            row={chosen}
            isTop={chosen === top}
            baseline={baseline}
            objective={objective}
            tried={tried}
            comboText={comboText}
            actions={
              <>
                {chosen !== top && <Button size="sm" onClick={() => onPick(top.index)}>{t`看最好的一组`}</Button>}
                <Button size="sm" onClick={() => onOpen(chosen.index)}>{t`看完整报告`}</Button>
                {proof(chosen.index).button}
                {apply(job.combos[chosen.index]!)}
              </>
            }
          />
          {proof(chosen.index).view}
          {/* 换目标或重跑后，热力图里其余参数回到最好的那一组。 */}
          <Surface
            key={`${job.startedAt}:${objective}`}
            job={job}
            objective={objective}
            top={top}
            inputs={inputs}
            onPick={onPick}
          />
        </>
      )}
      {ranked.length > 0 && (
        <ResultTable job={job} ranked={ranked} chosen={running ? null : chosen} inputs={inputs} onOpen={onOpen} />
      )}
    </>
  )
}

function Progress({ job, done, onCancel }: { job: OptimizeJob; done: number; onCancel: () => void }) {
  const { t } = useLingui()
  const duration = useDuration()
  const running = job.state === 'running'
  const words = () => {
    if (job.state === 'running') {
      if (job.rows.length === 0) return [t`正在优化`, t`正在准备…`]
      const each = (job.lastAt - job.startedAt) / job.rows.length
      const left = duration(each * (job.combos.length - job.rows.length))
      return [t`正在优化`, t`还要大约 ${left} · ${job.threads} 个线程`]
    }
    if (job.state === 'done') {
      const spent = duration((job.finishedAt ?? job.lastAt) - job.startedAt)
      return [t`优化完成`, t`用时 ${spent}`]
    }
    if (job.state === 'cancelled') return [t`已取消`, t`下面只是已经跑完的这些组，没跑到的可能更好。`]
    return [t`中途断了`, t`本机服务断了或出错（${job.state.error}），下面只是断之前跑完的这些组。`]
  }
  const [title, summary] = words()
  return (
    <BatchProgress
      title={title}
      done={done}
      total={job.total}
      tone={job.state === 'done' ? 'ok' : running ? 'neutral' : 'warn'}
      progressLabel={t`参数优化进度`}
      actions={running && <Button size="sm" onClick={onCancel}>{t`取消`}</Button>}
      summary={summary}
    />
  )
}

/** 选中的一组：跟现在的参数并排比，写明哪里靠不住。 */
function Chosen({
  job,
  row,
  isTop,
  baseline,
  objective,
  tried,
  comboText,
  actions,
}: {
  job: OptimizeJob
  row: GoodRow
  isTop: boolean
  baseline: GoodRow | null
  objective: Objective
  tried: number
  comboText: (combo: readonly number[]) => string
  actions: ReactNode
}) {
  const { t } = useLingui()
  const names = useObjectiveNames()
  const objectiveText = useObjectiveText()
  const around = surroundings(job.axes, job.combos, job.rows, row.index, objective)
  const finished = job.rows.filter((item) => item.index < job.total)
  const carried = carriedOver(finished)
  const goal = names[objective]
  const heading = isTop ? t`最好的一组` : t`选中的一组`
  const combo = comboText(job.combos[row.index]!)
  type Line = { id: string; label: string; stats: GoodRow['inSample'] }
  const lines: Line[] = [
    { id: 'in', label: t`${heading} · 样本内`, stats: row.inSample },
    {
      id: 'out',
      label: job.dropped?.from === 'split' ? t`${heading} · 样本外 · 没算资金费` : t`${heading} · 样本外`,
      stats: row.outSample,
    },
    { id: 'whole', label: job.dropped ? t`整段 · 没算资金费` : t`整段 · 用回图上就是这个数`, stats: row.whole },
    ...(baseline && baseline.index !== row.index
      ? [
          { id: 'nowIn', label: t`优化前的参数 · 样本内`, stats: baseline.inSample },
          { id: 'nowOut', label: t`优化前的参数 · 样本外`, stats: baseline.outSample },
        ]
      : []),
  ]
  const outside = outcome(row.outSample)
  const warnings = [
    tooFew(row)
      ? t`样本内仅 ${row.inSample.trades} 笔平仓（不到 ${MIN_SAMPLE_TRADES}），好坏多半碰巧。`
      : null,
    outside === 'none' ? t`样本外一笔都没平仓，看不出好坏。` : null,
    outside === 'few' ? t`样本外仅 ${row.outSample.trades} 笔平仓（不到 ${MIN_SAMPLE_TRADES}），看不出好坏。` : null,
    outside === 'lost' && row.inSample.profit > 0
      ? t`换到样本外就不赚钱了（${percent(row.outSample.returnRate)}）。`
      : null,
    row.inSample.profit <= 0 ? t`这一组在样本内也不赚钱。` : null,
    around.isolated && row.inSample.profit > 0 ? t`周围多数不赚钱，参数稍微一动结果就变，这一组可能只是碰巧。` : null,
  ].filter((text) => text !== null)
  // 夏普按天算：天数少于回测报告用的下限时，几天的波动就能把它放得很大。
  const { bars } = job.request
  const days = (from: number, to: number) => Math.ceil((bars[to]!.time - bars[from]!.time) / DAY)
  const [inDays, outDays] = [days(0, job.split - 1), days(job.split, bars.length - 1)]
  const shortSharpe =
    Math.min(inDays, outDays) < MIN_SAMPLE_HELD_DAYS &&
    [row.inSample, row.outSample].some((item) => item.sharpe !== null)
  const median = objectiveText(objective, around.median)
  const worst = objectiveText(objective, around.worst)
  return (
    <section className="kc-opt-chosen" aria-label={heading}>
      <div className="kc-backtest-bar">
        <strong className="kc-backtest-title" title={combo}>{t`${heading}：${combo}`}</strong>
        {actions}
      </div>
      {warnings.length > 0 && (
        <ul className="kc-opt-warnings" aria-label={t`要小心`}>
          {warnings.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      )}
      <ListTable
        label={t`样本内外对比`}
        rows={lines}
        rowId={(line) => line.id}
        columns={[
          { id: 'label', label: t`哪一段`, width: 180, text: (line: Line) => line.label },
          { id: 'profit', label: t`盈亏`, width: 90, align: 'end', text: (line) => signed(line.stats.profit) },
          { id: 'rate', label: t`收益率`, width: 80, align: 'end', text: (line) => percent(line.stats.returnRate) },
          {
            id: 'dd',
            label: t`最大回撤`,
            width: 80,
            align: 'end',
            text: (line) => percent(line.stats.maxDrawdownRate),
          },
          { id: 'sharpe', label: t`夏普`, width: 64, align: 'end', text: (line) => ratio(line.stats.sharpe) },
          {
            id: 'pf',
            label: t`盈利因子`,
            width: 80,
            align: 'end',
            text: (line) => objectiveText('profitFactor', objectiveValue(line.stats, 'profitFactor')),
          },
          { id: 'win', label: t`胜率`, width: 72, align: 'end', text: (line) => percent(line.stats.winRate) },
          { id: 'trades', label: t`平仓笔数`, width: 80, align: 'end', text: (line) => String(line.stats.trades) },
        ]}
      />
      {shortSharpe && (
        <p className="kc-backtest-note">
          {t`样本约 ${inDays}/${outDays} 天，低于 ${MIN_SAMPLE_HELD_DAYS} 天门槛，夏普不可信；加长区间。`}
        </p>
      )}
      <p className="kc-backtest-note" data-testid="optimize-around">
        {around.count > 0
          ? t`${goal}：邻近 ${around.count} 组，${around.profitable} 赚钱，中位 ${median}，最差 ${worst}。`
          : t`周围没有跑完的组可以比。`}
      </p>
      <p className="kc-backtest-note" data-testid="optimize-tried">
        {tried > finished.length
          ? t`试过 ${finished.length} 组（共 ${tried} 组），最好那组多半碰巧。`
          : t`试了 ${finished.length} 组，最好那组多半碰巧。`}
        <br />
        {carried.inSample === 0
          ? t`样本内没有一组赚钱。`
          : carried.unclear > 0
            ? t`样本内赚钱 ${carried.inSample} 组中，样本外也赚 ${carried.both} 组，${carried.unclear} 组笔数不足。`
            : t`样本内赚钱 ${carried.inSample} 组里，样本外也赚钱的有 ${carried.both} 组。`}
      </p>
    </section>
  )
}

function Surface({
  job,
  objective,
  top,
  inputs,
  onPick,
}: {
  job: OptimizeJob
  objective: Objective
  top: GoodRow
  inputs: readonly NumericInput[]
  onPick: (at: number) => void
}) {
  const { t } = useLingui()
  const nameOf = useInputName()
  const names = useObjectiveNames()
  const objectiveText = useObjectiveText()
  const axes = job.axes.filter((axis) => axis.values.length > 1)
  const combo = job.combos[top.index]!
  const [slice, setSlice] = useState(() => Object.fromEntries(axes.map((axis) => [axis.key, combo[axis.index]!])))
  const unbounded = job.rows
    .filter(isGood)
    .some((row) => row.index < job.total && !tooFew(row) && noLimit(objectiveValue(row.inSample, objective)))
  const points = useMemo(
    () =>
      job.rows
        .filter(isGood)
        .filter((row) => row.index < job.total)
        .map((row) => ({
          id: String(row.index),
          params: Object.fromEntries(job.axes.map((axis) => [axis.key, job.combos[row.index]![axis.index]!])),
          metrics: { value: shade(row, objective) },
        })),
    [job, objective],
  )
  if (axes.length < 2) return <p className="kc-backtest-note">{t`两个参数一起调，这里会画出热力图。`}</p>
  if (tooFew(top))
    return <p className="kc-backtest-note">{t`各组平仓都不到 ${MIN_SAMPLE_TRADES} 笔，不画热力图。`}</p>
  const pick = (target: EventTarget) => {
    const cell = target instanceof Element ? target.closest<HTMLElement>('[data-slot="param-surface-cell"]') : null
    if (cell?.dataset.id) onPick(Number(cell.dataset.id))
  }
  return (
    // KatanaUI 的热力图没有选中回调（2026-12-26 核对 0.8.0），格子上有 data-id，在外面接。
    <div
      className="kc-opt-surface"
      onClick={(event) => pick(event.target)}
      onKeyDownCapture={(event: KeyboardEvent) => {
        if (event.key === 'Enter' || event.key === ' ') pick(event.target)
      }}
    >
      <ParamSurfaceHeatmap
        label={t`参数热力图（样本内）`}
        points={points}
        params={axes.map((axis) => ({
          key: axis.key,
          name: nameOf(inputs.find((input) => input.key === axis.key)?.title ?? axis.key),
        }))}
        metrics={[
          {
            key: 'value',
            name: t`样本内${names[objective]}`,
            format: (value) => objectiveText(objective, value),
            goal: 'max',
          },
        ]}
        slice={slice}
        onSliceChange={setSlice}
        formatRatio={(value) => `${Math.round(value * 100)}%`}
        labels={{
          xAxis: t`横轴`,
          yAxis: t`纵轴`,
          metric: t`目标`,
          slice: t`固定`,
          best: t`最好`,
          spike: t`孤立`,
          cell: t`这一格`,
          neighborhood: t`最好的一格周围`,
          neighbors: t`相邻几格`,
          mean: t`平均`,
          variance: t`方差`,
          retention: t`平均 ÷ 最好`,
          noValue: '—',
          missing: t`没跑这一组`,
          idle: t`指着一格看它的参数`,
          empty: t`没有结果`,
        }}
      />
      {points.some((point) => point.metrics.value === null) && (
        <p className="kc-backtest-note">
          {unbounded
            ? t`空格：平仓不足 ${MIN_SAMPLE_TRADES} 笔、无亏损/回撤或算不出。看下表。`
            : t`空格：平仓不足 ${MIN_SAMPLE_TRADES} 笔或算不出。看下表。`}
        </p>
      )}
    </div>
  )
}

function ResultTable({
  job,
  ranked,
  chosen,
  inputs,
  onOpen,
}: {
  job: OptimizeJob
  ranked: readonly GoodRow[]
  chosen: GoodRow | null
  inputs: readonly NumericInput[]
  onOpen: (at: number) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const nameOf = useInputName()
  const objectiveText = useObjectiveText()
  const [sort, setSort] = useState<{ id: string; desc: boolean } | null>(null)
  const [refused, setRefused] = useState(false)
  const place = useMemo(() => new Map(ranked.map((row, at) => [row.index, at + 1])), [ranked])
  const swept = inputs.filter((input) => job.axes.some((axis) => axis.key === input.key))
  const figure = (
    id: string,
    label: string,
    value: (row: GoodRow) => number | null,
    text: (value: number | null) => string = percent,
  ): ListColumn<GoodRow> => ({
    id,
    label,
    width: 104,
    align: 'end',
    type: 'number',
    value: (row) => value(row) ?? undefined,
    text: (row) => text(value(row)),
  })
  const columns: ListColumn<GoodRow>[] = [
    { id: 'place', label: t`名次`, width: 52, type: 'number', align: 'end', value: (row) => place.get(row.index) },
    ...swept.map((input) =>
      figure(`p:${input.key}`, nameOf(input.title), (row) => job.combos[row.index]![input.index]!, String),
    ),
    figure('in:rate', t`样本内收益`, (row) => row.inSample.returnRate),
    figure('in:dd', t`样本内回撤`, (row) => row.inSample.maxDrawdownRate),
    figure('in:sharpe', t`样本内夏普`, (row) => row.inSample.sharpe, ratio),
    figure(
      'in:pf',
      t`样本内盈利因子`,
      (row) => objectiveValue(row.inSample, 'profitFactor'),
      (value) => objectiveText('profitFactor', value),
    ),
    {
      ...figure('in:trades', t`样本内笔数`, (row) => row.inSample.trades),
      text: (row) => (tooFew(row) ? t`${row.inSample.trades} 太少` : String(row.inSample.trades)),
      tone: (row) => (tooFew(row) ? 'muted' : undefined),
    },
    figure('out:rate', t`样本外收益`, (row) => row.outSample.returnRate),
    figure('out:dd', t`样本外回撤`, (row) => row.outSample.maxDrawdownRate),
    figure('out:trades', t`样本外笔数`, (row) => row.outSample.trades, String),
  ]
  return (
    <>
      <p className="kc-backtest-note" role="status">
        {refused
          ? t`样本外只核对，不排序。`
          : t`点行看报告；名次只看样本内。`}
      </p>
      <DataGrid
        label={t`优化结果`}
        rows={ranked}
        rowId={(row) => String(row.index)}
        columns={columns}
        layout={columns.map(({ id, label, width, align }) => ({ id, label, width, align, visible: true }))}
        sort={sort}
        onSortChange={(next) => {
          const blocked = next?.id.startsWith('out:') ?? false
          setRefused(blocked)
          if (!blocked) setSort(next)
        }}
        onOpen={(row) => onOpen(row.index)}
        isOpened={(row) => row === chosen}
        timeZone={zone}
        fit
        stretch
        maxHeight={360}
        collapseColumns={false}
      />
    </>
  )
}
