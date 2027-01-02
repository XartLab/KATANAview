// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { splitBar } from '@katanaview/market/backtest-stats'
import type { Instrument } from '@katanaview/market/instruments'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { toBacktest } from '../../analysis/pine/strategy'
import { rerunPineStrategy } from '../../analysis/pine/study'
import { parseScript } from '../../analysis/script/definition'
import { research } from '../../connections/sources/research'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { NumberInput } from '../../ui/NumberInput'
import { Select } from '../../ui/Select'
import { usePanelHost } from '../kit/host'
import { reportState } from '../kit/order/current-report'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { LayerParams, PanelInstance } from '../kit/types'
import {
  comboCount,
  defaultRange,
  estimateMs,
  expand,
  MAX_COMBOS,
  numericInputs,
  OBJECTIVES,
  pineComboInputs,
  pineCurrentInputs,
  pineNumericInputs,
  rangeCount,
  rangeProblem,
  rangeValues,
  type NumericInput,
  type Objective,
  type Range,
} from './optimize-model'
import {
  cancelOptimize,
  drift,
  followCharts,
  jobSource,
  probe,
  runBars,
  runSource,
  startOptimize,
  triedKey,
  updateOptimize,
  useOptimize,
  wholeRequest,
} from './optimize-store'
import { CostInputs, CostLine, fundingLeftOut, useRunCostText } from './CostLine'
import { OptimizeResults } from './OptimizeResults'
import { ProofButton, ProofView } from './ProofView'
import type { SaveCosts } from './use-cost-lever'
import { useDuration, useInputName, useObjectiveNames } from './use-optimize-labels'

// 参数优化（#1105，决策记录 0065；#3987 支持 Pine）：选范围、批量回测、比较、看某一组的完整报告、用回图上。
// 行情、成交设置跟图上那份报告一致，只换参数。

const NO_INPUTS: NumericInput[] = []

const sameNumbers = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((value, index) => value === b[index])

export function OptimizeView({
  run,
  chart,
  riskFree,
  save,
  onApply,
  report,
  instrument,
}: {
  run: StrategyRun
  chart: PanelInstance
  riskFree: number
  save: SaveCosts
  onApply: (params: LayerParams) => void
  /** 画一份完整报告（报告组件在 BacktestBody）。 */
  report: (preview: StrategyRun) => ReactNode
  /** 换一段再验时按新的日期重取 A 股的涨跌幅。 */
  instrument: Instrument | null
}) {
  const { t } = useLingui()
  const nameOf = useInputName()
  const costText = useRunCostText()
  const { store } = usePanelHost()
  useEffect(() => followCharts(store), [store])
  const entry = useOptimize(run.key)
  const layer = chart.config.layers.find((item) => item.id === run.layerId)
  const isPine = run.origin === 'pine'
  const script = !isPine ? layer?.script : undefined
  const parsed = script ? parseScript(script) : null
  const pineInputs = run.pineScript ? pineNumericInputs(run.pineScript.schema) : NO_INPUTS
  const scriptInputs = parsed?.ok ? numericInputs(parsed.definition.inputs) : NO_INPUTS
  const inputs = isPine ? pineInputs : scriptInputs
  const [preview, setPreview] = useState<{ index: number; run: StrategyRun } | null>(null)
  const loading = useRef<AbortController | null>(null)
  useEffect(() => () => loading.current?.abort(), [])

  const bars = runBars(run)
  const pineCurrent = run.pineScript ? pineCurrentInputs(run.pineScript.schema, run.pineScript.inputs) : null
  const current = isPine ? pineCurrent : (run.request?.inputs ?? null)
  const hasRun = isPine ? Boolean(run.pineScript && run.pineMarket) : Boolean(run.request)
  // 换了脚本或品种，旧结果跟现在的图无关。
  const sourceKey = runSource(run)
  const job =
    entry.job && sourceKey !== undefined && jobSource(entry.job) === sourceKey && entry.job.run.symbol === run.symbol
      ? entry.job
      : null
  const running = job?.state === 'running'
  // 图上改了还没算完：手里的请求是旧的，不拿它开跑，也不跟它比哪组正用着。
  const state = reportState(run, chart)

  const probeKey = JSON.stringify([triedKey(run), current])
  const ready = hasRun && run.status.kind === 'done' && state === 'current' && inputs.length > 0
  const measure = useEffectEvent((signal: AbortSignal) => {
    if (entry.probe?.key !== probeKey) void probe(run.key, run, probeKey, signal)
  })
  useEffect(() => {
    if (!ready || running) return
    const abort = new AbortController()
    measure(abort.signal)
    return () => abort.abort()
  }, [ready, running, probeKey])

  if (!hasRun || !current) return <p className="kc-backtest-note">{t`这份策略还没跑过，跑完一次才能优化参数。`}</p>
  if (inputs.length === 0) return <p className="kc-backtest-note">{t`没有可调数字参数，加在脚本 inputs 里。`}</p>

  const spent = costText(run)
  const comboText = (combo: readonly number[]) =>
    inputs.map((input) => `${nameOf(input.title)} ${combo[input.index]}`).join(' · ')

  const open = async (at: number) => {
    if (!job) return
    loading.current?.abort()
    const abort = new AbortController()
    loading.current = abort
    if (job.pine) {
      const chosenScript = {
        ...job.pine.script,
        inputs: pineComboInputs(job.pine.script.schema, job.pine.script.inputs, job.combos[at]!),
      }
      const shell: StrategyRun = {
        ...job.run,
        key: `${run.key}#${at}`,
        pineScript: chosenScript,
        pineMarket: { bars: job.pine.bars, tickSize: chosenScript.tick },
        status: { kind: 'running' },
      }
      updateOptimize(run.key, { picked: at })
      setPreview({ index: at, run: shell })
      const reply = await rerunPineStrategy(chosenScript, job.pine.bars, job.pine.market)
      if (abort.signal.aborted) return
      if (reply.ok) {
        const { result, signals } = toBacktest(reply.strategy)
        setPreview({
          index: at,
          run: {
            ...shell,
            signals,
            initialCapital: reply.strategy.initial_capital,
            status: { kind: 'done', result },
          },
        })
      } else {
        setPreview({ index: at, run: { ...shell, status: { kind: 'error', message: reply.error } } })
      }
      return
    }
    const chosen = { ...wholeRequest(job), inputs: job.combos[at]! }
    const shell: StrategyRun = {
      ...job.run,
      key: `${run.key}#${at}`,
      request: chosen,
      status: { kind: 'running' },
    }
    updateOptimize(run.key, { picked: at })
    setPreview({ index: at, run: shell })
    const reply = await research.backtest(chosen, abort.signal)
    if (abort.signal.aborted) return
    const status: StrategyRun['status'] = reply.ok
      ? { kind: 'done', result: reply.value }
      : reply.reason === 'absent'
        ? { kind: 'absent' }
        : { kind: 'error', message: reply.message }
    setPreview({ index: at, run: { ...shell, status } })
  }
  const apply = (combo: readonly number[]) =>
    state === 'updating' ? (
      <Button size="sm" disabled>{t`正在重算`}</Button>
    ) : sameNumbers(combo, current) ? (
      <Button size="sm" disabled>{t`图上正用着这组`}</Button>
    ) : (
      <Button
        size="sm"
        variant="primary"
        disabled={state !== 'current'}
        onClick={() =>
          onApply({
            ...layer?.params,
            ...Object.fromEntries(inputs.map((input) => [input.key, combo[input.index]!])),
          })
        }
      >{t`用这组参数`}</Button>
    )

  if (preview && job)
    return (
      <>
        <div className="kc-backtest-bar" role="group" aria-label={t`这一组参数`}>
          <Button
            size="sm"
            onClick={() => {
              loading.current?.abort()
              setPreview(null)
            }}
          >{t`返回优化结果`}</Button>
          <span className="kc-backtest-title">{comboText(job.combos[preview.index]!)}</span>
          {apply(job.combos[preview.index]!)}
        </div>
        <p className="kc-backtest-note">
          {costText(job.dropped ? fundingLeftOut(job.run) : job.run).text}
          {t`。`}
          {job.dropped ? t`整段没算资金费；图上历史够时会算上。` : t`跟图上那份报告按同一套成本算，用回图上数不变。`}
        </p>
        <CostLine run={{ ...preview.run, costs: undefined }} />
        {report(preview.run)}
      </>
    )

  return (
    <div className="kc-opt">
      <Setup
        runKey={run.key}
        bars={bars}
        inputs={inputs}
        current={current}
        ranges={entry.ranges}
        objective={entry.objective}
        probe={entry.probe?.key === probeKey ? entry.probe : null}
        running={running}
        state={state}
        onStart={(ranges) => {
          const axes = inputs.flatMap((input) => {
            const range = ranges[input.key]!
            return range.on ? [{ index: input.index, key: input.key, values: rangeValues(range) }] : []
          })
          // 用了哪些范围记下来：之后应用参数，范围不跟着重新居中。
          updateOptimize(run.key, { ranges })
          void startOptimize(run.key, run, axes, expand(axes, current), riskFree)
        }}
      />
      <div className="kc-backtest-bar">
        <span>{t`计入成本`}</span>
        <CostInputs run={run} save={save} disabled={running} />
      </div>
      <CostLine run={run} />
      <p className="kc-backtest-note">
        {spent.missing && t`成本少算了，结果比实际好看，交易越频繁差得越多。`}
        {t`图上那份报告用的也是这一套，在这里改，图上跟着重跑。`}
      </p>
      {job && (
        <OptimizeResults
          job={job}
          changed={drift(job, run, { inputs, riskFree })}
          chartBars={bars.length}
          tried={entry.tried.count}
          objective={entry.objective}
          picked={entry.picked}
          inputs={inputs}
          comboText={comboText}
          onCancel={() => cancelOptimize(run.key)}
          onPick={(at) => updateOptimize(run.key, { picked: at })}
          onOpen={(at) => void open(at)}
          apply={apply}
          proof={(at) => ({
            button: <ProofButton runKey={run.key} job={job} at={at} instrument={instrument} />,
            view: <ProofView runKey={run.key} job={job} at={at} instrument={instrument} />,
          })}
        />
      )}
    </div>
  )
}

function Setup({
  runKey,
  bars,
  inputs,
  current,
  ranges: saved,
  objective,
  probe: measured,
  running,
  state,
  onStart,
}: {
  runKey: string
  bars: readonly Bar[]
  inputs: readonly NumericInput[]
  current: readonly number[]
  ranges: Record<string, Range>
  objective: Objective
  probe: { ms: number; limit: number; bars: number } | null
  running: boolean
  state: ReturnType<typeof reportState>
  onStart: (ranges: Record<string, Range>) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const nameOf = useInputName()
  const duration = useDuration()
  const objectives = useObjectiveNames()
  // 默认调前两个参数：两个一起调才有热力图。
  const ranges = Object.fromEntries(
    inputs.map((input, at) => [input.key, saved[input.key] ?? defaultRange(input, current[input.index]!, at < 2)]),
  )
  const why = (input: NumericInput, range: Range) => {
    switch (range.on ? rangeProblem(input, range) : null) {
      case 'step':
        return t`步长要大于 0`
      case 'order':
        return t`起点不能大于终点`
      case 'integer':
        return t`这个参数只能是整数`
      case 'bounds':
        return t`只能在 ${input.min} 到 ${input.max} 之间`
      default:
        return null
    }
  }
  const problems = inputs.map((input) => why(input, ranges[input.key]!))
  const broken = problems.some((problem) => problem !== null)
  const count = broken ? 0 : comboCount(Object.values(ranges))
  const total = bars.length
  const split = splitBar(total)
  const set = (key: string, change: Partial<Range>) =>
    updateOptimize(runKey, { ranges: { ...ranges, [key]: { ...ranges[key]!, ...change } } })
  const time = (at: number) => formatDateTime(bars[at]!.time, zone)
  const status = () => {
    if (split < 1) return t`K 线太少，切不出样本内外两段。`
    if (broken) return t`先改好上面标出的范围。`
    if (count === 0) return t`至少勾一个参数。`
    if (count > MAX_COMBOS) return t`${count} 组，超上限 ${MAX_COMBOS}：放大步长或取消一个参数。`
    if (!measured) return t`${count} 组，一次最多 ${MAX_COMBOS} 组`
    const spent = duration(estimateMs((measured.ms * total) / measured.bars, count, measured.limit))
    return t`${count} 组 · 约 ${spent} · 最多 ${measured.limit} 线程`
  }
  return (
    <>
      <div className="kc-opt-ranges" role="group" aria-label={t`参数范围`}>
        <span>{t`调哪些参数`}</span>
        <span>{t`现在`}</span>
        <span>{t`从`}</span>
        <span>{t({ message: '到', context: 'column' })}</span>
        <span>{t`步长`}</span>
        <span>{t`几档`}</span>
        {inputs.map((input, at) => {
          const range = ranges[input.key]!
          const name = nameOf(input.title)
          const box = (field: 'from' | 'to' | 'step', label: string) => (
            <NumberInput
              size="sm"
              width={84}
              label={label}
              value={range[field]}
              step={input.step}
              invalid={problems[at] !== null}
              disabled={running || !range.on}
              onValue={(value) => set(input.key, { [field]: value })}
            />
          )
          return (
            <div key={input.key} className="kc-opt-range">
              <Checkbox checked={range.on} disabled={running} onChange={(on) => set(input.key, { on })}>
                {name}
              </Checkbox>
              <span>{current[input.index]}</span>
              {box('from', t`${name} 从`)}
              {box('to', t`${name} 到`)}
              {box('step', t`${name} 步长`)}
              <span role={problems[at] ? 'alert' : undefined}>
                {problems[at] ?? (range.on ? rangeCount(range) : t`不调`)}
              </span>
            </div>
          )
        })}
      </div>
      <div className="kc-backtest-bar">
        <span className="kc-backtest-opt">
          {t`按什么挑`}
          <Select
            label={t`按什么挑`}
            value={objective}
            options={OBJECTIVES.map((key) => [key, objectives[key]] as const)}
            onValue={(key) => updateOptimize(runKey, { objective: key as Objective, picked: null })}
          />
        </span>
        <Button
          size="sm"
          variant="primary"
          disabled={running || state !== 'current' || count === 0 || count > MAX_COMBOS || split < 1}
          onClick={() => onStart(ranges)}
        >
          {state === 'updating' ? t`正在重算` : t`开始优化`}
        </Button>
        <span data-testid="optimize-count">{status()}</span>
      </div>
      {Object.values(ranges).filter((range) => range.on).length > 1 && (
        <p className="kc-backtest-note">{t`参数关系不检查，无效搭配也计入。`}</p>
      )}
      {split >= 1 && (
        <p className="kc-backtest-note">
          {t`共 ${total} 根：前 70% 样本内（${time(0)}–${time(split - 1)}），后 30% 样本外。`}
        </p>
      )}
    </>
  )
}
