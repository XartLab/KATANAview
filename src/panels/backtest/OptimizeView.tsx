// SPDX-License-Identifier: AGPL-3.0-only
import { splitBar } from '@katanaview/market/backtest-stats'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { MAX_COMMISSION_PERCENT, MAX_SLIPPAGE_TICKS, parseScript } from '../../analysis/script/definition'
import { research, type BacktestRequest } from '../../connections/sources/research'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { NumberInput } from '../../ui/NumberInput'
import { Select } from '../../ui/Select'
import { usePanelHost } from '../kit/host'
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
  rangeCount,
  rangeProblem,
  rangeValues,
  withCosts,
  type Costs,
  type NumericInput,
  type Objective,
  type Range,
} from './optimize-model'
import {
  cancelOptimize,
  costsOf,
  drift,
  followCharts,
  probe,
  startOptimize,
  triedKey,
  updateOptimize,
  useOptimize,
} from './optimize-store'
import { OptimizeResults } from './OptimizeResults'
import { useDuration, useInputName, useObjectiveNames } from './use-optimize-labels'

// 参数优化（#1105，决策记录 0065）：选范围、批量回测、比较、看某一组的完整报告、用回图上。
// 行情、成交设置跟图上那份报告是同一份请求，只换参数。

const NO_INPUTS: NumericInput[] = []

const sameNumbers = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((value, index) => value === b[index])

export function OptimizeView({
  run,
  chart,
  riskFree,
  onApply,
  report,
}: {
  run: StrategyRun
  chart: PanelInstance
  riskFree: number
  onApply: (params: LayerParams) => void
  /** 画一份完整报告（报告组件在 BacktestBody）。 */
  report: (preview: StrategyRun) => ReactNode
}) {
  const { t } = useLingui()
  const nameOf = useInputName()
  const costText = useCostText()
  const { store } = usePanelHost()
  useEffect(() => followCharts(store), [store])
  const entry = useOptimize(run.key)
  const costs = costsOf(entry, run.symbol)
  const layer = chart.config.layers.find((item) => item.id === run.layerId)
  const script = layer?.script
  const parsed = script ? parseScript(script) : null
  const inputs = parsed?.ok ? numericInputs(parsed.definition.inputs) : NO_INPUTS
  const [preview, setPreview] = useState<{ index: number; run: StrategyRun } | null>(null)
  const loading = useRef<AbortController | null>(null)
  useEffect(() => () => loading.current?.abort(), [])

  const request = run.request
  // 换了脚本或品种，旧结果跟现在的图无关。
  const job =
    entry.job && entry.job.request.source === request?.source && entry.job.run.symbol === run.symbol ? entry.job : null
  const running = job?.state === 'running'

  const probeKey = JSON.stringify([triedKey(run), request?.inputs])
  const ready = run.status.kind === 'done' && inputs.length > 0
  const measure = useEffectEvent((signal: AbortSignal) => {
    if (entry.probe?.key !== probeKey) void probe(run.key, run, probeKey, signal)
  })
  useEffect(() => {
    if (!ready || running) return
    const abort = new AbortController()
    measure(abort.signal)
    return () => abort.abort()
  }, [ready, running, probeKey])

  if (!request)
    return (
      <p className="kc-backtest-note">
        {run.origin === 'pine'
          ? t`Pine 策略还不能优化参数：批量回测只跑脚本策略。`
          : t`这份策略还没跑过，跑完一次才能优化参数。`}
      </p>
    )
  if (inputs.length === 0)
    return (
      <p className="kc-backtest-note">
        {t`这个策略没有能调的数字参数。在脚本声明的 inputs 里加整数或小数参数，这里就能选范围。`}
      </p>
    )

  const current = request.inputs
  const comboText = (combo: readonly number[]) =>
    inputs.map((input) => `${nameOf(input.title)} ${combo[input.index]}`).join(' · ')

  const open = async (at: number) => {
    if (!job) return
    const { slippage_ticks: ticks } = job.request.strategy
    loading.current?.abort()
    const abort = new AbortController()
    loading.current = abort
    const chosen = { ...job.request, inputs: job.combos[at]! }
    const shell: StrategyRun = {
      ...job.run,
      key: `${run.key}#${at}`,
      request: chosen,
      slippage: { ticks, tick: job.request.tickSize },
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
    sameNumbers(combo, current) ? (
      <Button size="sm" disabled>{t`图上正用着这组`}</Button>
    ) : (
      <Button
        size="sm"
        variant="primary"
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
          {costText(job.request)}
          {t`。`}
          {!job.request.ashare && t`同向加减仓只按差额收费，从空仓到清空算一笔平仓。`}
          {t`图上那份报告不算这里填的成本，用回图上后收益和笔数可能不一样。`}
        </p>
        {report(preview.run)}
      </>
    )

  return (
    <div className="kc-opt">
      <Setup
        runKey={run.key}
        bars={request.bars}
        inputs={inputs}
        current={current}
        ranges={entry.ranges}
        objective={entry.objective}
        probe={entry.probe?.key === probeKey ? entry.probe : null}
        running={running}
        onStart={(ranges) => {
          const axes = inputs.flatMap((input) => {
            const range = ranges[input.key]!
            return range.on ? [{ index: input.index, key: input.key, values: rangeValues(range) }] : []
          })
          // 用了哪些范围记下来：之后应用参数，范围不跟着重新居中。
          updateOptimize(run.key, { ranges })
          void startOptimize(run.key, run, axes, expand(axes, current), riskFree, costs)
        }}
      />
      <CostSettings
        request={request}
        costs={costs}
        disabled={running}
        onCosts={(next) => updateOptimize(run.key, { costs: { ...next, symbol: run.symbol } })}
      />
      {job && (
        <OptimizeResults
          job={job}
          changed={drift(job, run, { inputs, riskFree, costs })}
          chartBars={request.bars.length}
          tried={entry.tried.count}
          objective={entry.objective}
          picked={entry.picked}
          inputs={inputs}
          comboText={comboText}
          onCancel={() => cancelOptimize(run.key)}
          onPick={(at) => updateOptimize(run.key, { picked: at })}
          onOpen={(at) => void open(at)}
          apply={apply}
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
  onStart,
}: {
  runKey: string
  bars: BacktestRequest['bars']
  inputs: readonly NumericInput[]
  current: readonly number[]
  ranges: Record<string, Range>
  objective: Objective
  probe: { ms: number; limit: number; bars: number } | null
  running: boolean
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
    if (count > MAX_COMBOS) return t`${count} 组，超过一次最多 ${MAX_COMBOS} 组：把步长放大，或少勾一个参数。`
    if (!measured) return t`${count} 组，一次最多 ${MAX_COMBOS} 组`
    const spent = duration(estimateMs((measured.ms * total) / measured.bars, count, measured.limit))
    return t`${count} 组，大约 ${spent}，最多 ${measured.limit} 个线程一起跑`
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
          disabled={running || count === 0 || count > MAX_COMBOS || split < 1}
          onClick={() => onStart(ranges)}
        >{t`开始优化`}</Button>
        <span data-testid="optimize-count">{status()}</span>
      </div>
      {Object.values(ranges).filter((range) => range.on).length > 1 && (
        <p className="kc-backtest-note">
          {t`每种搭配都会跑，不检查参数之间的关系：比如快线比慢线还长的那些组也算在里面。`}
        </p>
      )}
      {split >= 1 && (
        <p className="kc-backtest-note">
          {t`用图上这 ${total} 根 K 线，按时间切两段：前 70%（${time(0)} 至 ${time(split - 1)}）是样本内，用来挑；后 30%（到 ${time(total - 1)}）是样本外，只用来核对。`}
        </p>
      )}
    </>
  )
}

/** 一次回测算了哪些成本，没算的照实写。 */
function useCostText(): (request: BacktestRequest) => string {
  const { t } = useLingui()
  return ({ ashare, strategy: { commission_percent: commission, slippage_ticks: slippage } }) => {
    const fee = ashare ? t`手续费按 A 股费率` : commission > 0 ? t`手续费每笔成交 ${commission}%` : t`没算手续费`
    const slip = slippage > 0 ? t`滑点 ${slippage} 跳` : t`没算滑点`
    return ashare ? `${fee} · ${slip}` : t`${fee} · ${slip} · 没算资金费`
  }
}

/** 只在优化里算的手续费和滑点，和一句话写明算了什么、没算什么。只改优化用的请求，不动图上的设置，所以不影响「启动」。 */
function CostSettings({
  request,
  costs,
  disabled,
  onCosts,
}: {
  request: BacktestRequest
  costs: Costs | null
  disabled: boolean
  onCosts: (costs: Costs) => void
}) {
  const { t } = useLingui()
  const { commission_percent: commission, slippage_ticks: slippage } = withCosts(request, costs).strategy
  const costText = useCostText()
  const missing = (!request.ashare && commission === 0) || slippage === 0
  const extra =
    (!request.ashare && commission !== request.strategy.commission_percent) ||
    slippage !== request.strategy.slippage_ticks
  // 不知道最小价位时滑点加不上。
  const tick = Number(request.tickSize) > 0 ? request.tickSize : null
  // 填得跟图上一样就是没另填，继续跟着图上走。
  const set = (change: Partial<Costs>) => {
    const next = { commission: costs?.commission ?? null, slippage: costs?.slippage ?? null, ...change }
    onCosts({
      commission: next.commission === request.strategy.commission_percent ? null : next.commission,
      slippage: next.slippage === request.strategy.slippage_ticks ? null : next.slippage,
    })
  }
  return (
    <>
      <div className="kc-backtest-bar" role="group" aria-label={t`优化时计入的成本`}>
        <span>{t`计入成本`}</span>
        {!request.ashare && (
          <NumberInput
            size="sm"
            width={176}
            caption={t`手续费（每笔成交）`}
            unit="%"
            label={t`手续费，每笔成交额的百分比`}
            value={commission}
            min={0}
            max={MAX_COMMISSION_PERCENT}
            step={0.01}
            autoValue={0}
            autoText={t`不算`}
            disabled={disabled}
            onValueChange={(value) => set({ commission: value })}
          />
        )}
        {tick && (
          <NumberInput
            size="sm"
            width={148}
            caption={t`滑点`}
            unit={t({ message: '跳', context: 'unit' })}
            label={t`滑点（最小价位的跳数）`}
            value={slippage}
            min={0}
            max={Math.max(MAX_SLIPPAGE_TICKS, slippage)}
            step={1}
            autoValue={0}
            autoText={t`不算`}
            disabled={disabled}
            onValueChange={(value) => set({ slippage: value })}
          />
        )}
        {tick && <span>{t`1 跳 = ${tick}`}</span>}
      </div>
      <p className="kc-backtest-note" data-costs={missing ? 'missing' : 'counted'}>
        {costText(withCosts(request, costs))}
        {t`。`}
        {missing &&
          (request.ashare
            ? t`成本少算了，结果比实际好看，交易越频繁差得越多。`
            : t`成本少算了，结果比实际好看，交易越频繁差得越多：按你账户的费率填上再优化。`)}
        {!request.ashare && t`同向加减仓只按差额收费，从空仓到清空算一笔平仓，跟图上报告的笔数可能不一样。`}
        {extra && t`只在优化里算，图上那份报告不变，用回图上的也只有参数。`}
      </p>
    </>
  )
}
