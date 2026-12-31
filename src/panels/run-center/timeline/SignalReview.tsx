// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { dec } from '@katanaview/ledger'
import type { EngineSnapshot } from '@katanaview/market/wire/engine'
import type { HistoryInstance } from '@katanaview/market/wire/engine-history'
import { symbolRef } from '../../kit/engine-symbol'
import { loadSpanBars, spanBarsKey, type SpanBars, type SpanRequest } from '../../kit/order/backtest-bars'
import { useResolvedSymbol } from '../../kit/symbol/resolve-symbol'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { Select } from '../../../ui/Select'
import { NumberInput } from '../../../ui/NumberInput'
import { Segmented } from '../../../ui/Segmented'
import { StatStrip } from '../../../ui/StatStrip'
import { ListTable } from '../../kit/table/ListTable'
import { signalsIn, signalSpan, evaluateSignals, signalWindows, signalHorizons, type Signal } from './signal-review'

type Props = {
  from: number
  to: number
  row?: HistoryInstance
  strategy?: EngineSnapshot['strategies'][number]
  pick: (at: number) => void
}
export function SignalReview({ from, to, row, strategy, pick }: Props) {
  const { t } = useLingui()
  const [source, setSource] = useState('signal')
  const [picked, setPicked] = useState('')
  const archive = row?.forecasts ?? []
  const symbols = [
    ...new Set([
      ...archive.map((r) => symbolRef(r.instrument)),
      ...(row?.symbols.map(symbolRef) ?? []),
      ...(strategy ? [symbolRef(strategy.instrumentId)] : []),
    ]),
  ]
  const instrument = symbols.includes(picked) ? picked : symbols[0]
  const current = archive.filter((r) => symbolRef(r.instrument) === instrument)
  const known = row?.symbols.length === 1 && symbolRef(row.symbols[0]) === instrument
  const decisions = signalsIn(
    from,
    to,
    known ? row.decisions : [],
    [],
    current.filter((r) => r.source === 'signal'),
  )
  const answers = signalsIn(
    from,
    to,
    [],
    strategy && symbolRef(strategy.instrumentId) === instrument ? (strategy.aiAnswers ?? []) : [],
    current.filter((r) => r.source === 'answers'),
  )
  const hasData = !!(decisions.length || answers.length)
  const useAnswers = !!answers.length && (!decisions.length || source === 'answers')
  const signals = useAnswers ? answers : decisions
  const ambiguous = new Set(row?.spans.filter((s) => s.since <= to && s.until >= from).map((s) => s.account)).size > 1
  return (
    <>
      {symbols.length > 1 && (
        <Select
          label={t`信号品种`}
          value={instrument}
          options={symbols.map((s) => [s, s] as const)}
          onValue={setPicked}
        />
      )}
      {!!decisions.length && !!answers.length && (
        <Segmented
          label={t`信号来源`}
          size="sm"
          value={source}
          options={[
            ['signal', t`策略权重`],
            ['answers', t`模型回答`],
          ]}
          onValue={(value) => {
            if (value) setSource(value)
          }}
        />
      )}
      {!hasData ? (
        <p
          role="status"
          className="kc-tl-note"
        >{t`这段没有带方向的信号，扩大时段或切换实例。不会用成交方向补信号。`}</p>
      ) : !instrument || ambiguous ? (
        <p role="status" className="kc-tl-note">{t`记录无法确定唯一账户和品种，请缩小时段或选择单品种实例。`}</p>
      ) : (
        <>
          {!current.some((r) => r.source === (useAnswers ? 'answers' : 'signal') && r.at >= from && r.at <= to) && (
            <p className="kc-tl-note">{t`此段没有逐根预测记录，仅核对引擎保留的决定或回答。`}</p>
          )}
          <ReturnTable
            symbol={symbolRef(instrument)}
            signals={signals}
            to={to}
            pick={pick}
            label={useAnswers ? t`模型回答` : t`策略权重`}
          />
        </>
      )}
    </>
  )
}

const pct = (n: number | null) => (n == null ? '—' : (100 * n).toFixed(2) + '%')
function ReturnTable({
  symbol,
  signals,
  to,
  pick,
  label,
}: { symbol: string; signals: Signal[]; label: string } & Pick<Props, 'to' | 'pick'>) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [minutes, setMinutes] = useState(5)
  const [onlyHeld, setOnlyHeld] = useState(false)
  const [showCoverage, setShowCoverage] = useState(false)
  const [cost, setCost] = useState(0)
  const [durationReview, setDurationReview] = useState(false)
  const span = signalSpan(signals, to, durationReview ? 60 : minutes)
  const resolved = useResolvedSymbol(symbol)
  const request: SpanRequest | null =
    resolved.state === 'ready' && span
      ? { symbol, source: resolved.source.id, feed: resolved.source.feed(), interval: 'M1', adjust: 'none', span }
      : null
  const key = request ? spanBarsKey(request) : null
  const [result, setResult] = useState<{ key: string; data: SpanBars | null }>()
  const current = useEffectEvent(() => request)
  useEffect(() => {
    const next = current()
    if (!key || !next) return
    const stop = new AbortController()
    loadSpanBars(next, stop.signal).then(
      (data) => {
        if (!stop.signal.aborted) setResult({ key, data })
      },
      () => {
        if (!stop.signal.aborted) setResult({ key, data: null })
      },
    )
    return () => stop.abort()
  }, [key])
  const data = result?.key === key ? result.data : undefined
  const waiting = span && (resolved.state === 'loading' || (key && data === undefined))
  const failure = span && !waiting && (!key || !data)
  const { rows, count, hits, average, held, ic } = evaluateSignals(signals, data?.bars ?? [], to, minutes)
  const horizons = durationReview ? signalHorizons(signals, data?.bars ?? [], to, cost) : []
  const focused = horizons.find((row) => row.minutes === minutes)
  const shown = focused ? focused.samples.slice().reverse() : rows.filter((r) => !onlyHeld || r.holdout).reverse()
  const number = (value: number) => dec(String(value)).precision(9).toFixed()
  return (
    <>
      <div className="kc-tl-tools">
        <strong>
          {symbol} · {label}
        </strong>
        <Segmented
          size="sm"
          value={String(minutes)}
          label={t`信号后观察时长`}
          options={[
            ['1', t`1 分钟`],
            ['5', t`5 分钟`],
            ['15', t`15 分钟`],
            ['60', t`60 分钟`],
          ]}
          onValue={(id) => {
            if (id) setMinutes(Number(id))
          }}
        />
        <Button
          size="sm"
          disabled={durationReview}
          aria-pressed={durationReview || onlyHeld}
          onClick={() => setOnlyHeld(!onlyHeld)}
        >{t`只看留出段`}</Button>
        <Button
          size="sm"
          aria-pressed={durationReview}
          onClick={() => setDurationReview(!durationReview)}
        >{t`信号衰减`}</Button>
        <Button
          size="sm"
          aria-pressed={showCoverage}
          onClick={() => setShowCoverage(!showCoverage)}
        >{t`成本与覆盖`}</Button>
      </div>
      {waiting ? (
        <p role="status">{t`正在读取信号后的分钟行情`}</p>
      ) : failure ? (
        <p role="status">{t`分钟行情不可用，请检查品种和行情连接。`}</p>
      ) : (
        <>
          <StatStrip
            label={t`信号验证结果`}
            items={[
              { id: 'coverage', label: t`末段可核对`, value: count + '/' + held },
              { id: 'hit', label: t`方向命中率`, value: pct(count ? hits / count : null) },
              { id: 'result', label: t`方向收益均值`, value: pct(average) },
              { id: 'ic', label: t`信号与涨跌相关`, value: ic == null ? '—' : ic.toFixed(3) },
            ]}
          />
          <p className="kc-tl-note">{t`按记录时间取下一整分钟开盘价。末四分之一留出统计，含未下单信号。方向收益不含费用，未收盘或缺行情不计。`}</p>
          {data?.capped && <p role="status" className="kc-tl-note">{t`分钟行情只返回了末段，早期缺失不计入收益。`}</p>}
          {(showCoverage || durationReview) && (
            <div className="kc-tl-tools">
              {t`假设往返成本`}
              <NumberInput
                label={t`假设往返成本`}
                size="sm"
                min={0}
                step={0.1}
                unit="bp"
                width={105}
                value={cost}
                onValue={setCost}
              />
            </div>
          )}
          {durationReview && (
            <>
              <ListTable
                label={t`留出段信号衰减`}
                rows={horizons}
                rowId={(r) => String(r.minutes)}
                columns={[
                  {
                    id: 'minutes',
                    label: t`观察分钟`,
                    width: 86,
                    cell: (r) => (
                      <Button size="sm" aria-pressed={minutes === r.minutes} onClick={() => setMinutes(r.minutes)}>
                        {r.minutes}
                      </Button>
                    ),
                  },
                  { id: 'count', label: t`有效 / 不重叠`, width: 112, cell: (r) => r.count + ' / ' + r.samples.length },
                  {
                    id: 'overlap',
                    label: t`重叠剔除`,
                    width: 82,
                    align: 'end',
                    cell: (r) => String(r.held - r.samples.length),
                  },
                  { id: 'lost', label: t`缺价 / 待收盘`, width: 115, cell: (r) => r.gap + ' / ' + r.pending },
                  {
                    id: 'rank',
                    label: t`秩相关`,
                    width: 86,
                    align: 'end',
                    cell: (r) => (r.rankIc == null ? '—' : r.rankIc.toFixed(3)),
                  },
                  { id: 'gross', label: t`毛收益`, width: 88, align: 'end', cell: (r) => pct(r.gross) },
                  { id: 'net', label: t`扣费后`, width: 88, align: 'end', cell: (r) => pct(r.net) },
                  { id: 'hit', label: t`净胜率`, width: 88, align: 'end', cell: (r) => pct(r.hit) },
                  { id: 'ordered', label: t`已下单净收益`, width: 114, align: 'end', cell: (r) => pct(r.ordered) },
                  { id: 'unordered', label: t`未下单净收益`, width: 114, align: 'end', cell: (r) => pct(r.unordered) },
                ]}
              />
              <p className="kc-tl-note">{t`仅在留出段按记录顺序选取互不重叠的观察区间，缺行情不补位。秩相关比较信号与后续市场涨跌，同值并列。下表随所选时长显示入样记录，已下单与未下单均按信号方向估算。`}</p>
            </>
          )}
          {showCoverage && (
            <>
              <ListTable
                label={t`信号样本与覆盖`}
                rows={signalWindows(rows, cost)}
                rowId={(r) => String(r.holdout)}
                columns={[
                  { id: 'set', label: t`样本`, width: 65, cell: (r) => (r.holdout ? t`留出` : t`前段`) },
                  { id: 'count', label: t`有效 / 总数`, width: 92, cell: (r) => r.count + '/' + r.total },
                  { id: 'leak', label: t`跨段剔除`, width: 79, align: 'end', cell: (r) => String(r.overlap) },
                  { id: 'gap', label: t`缺行情`, width: 72, align: 'end', cell: (r) => String(r.gap) },
                  { id: 'pending', label: t`未走完`, width: 72, align: 'end', cell: (r) => String(r.pending) },
                  { id: 'idle', label: t`有效未下单`, width: 92, align: 'end', cell: (r) => String(r.unordered) },
                  { id: 'gross', label: t`毛收益均值`, width: 99, align: 'end', cell: (r) => pct(r.gross) },
                  { id: 'net', label: t`净收益均值`, width: 99, align: 'end', cell: (r) => pct(r.net) },
                  { id: 'hit', label: t`扣成本后胜率`, width: 107, align: 'end', cell: (r) => pct(r.hit) },
                ]}
              />
              <p className="kc-tl-note">{t`前段与留出段按记录时序划分，剔除跨入留出段的前段窗口。各信号独立扣费，不合并为策略净值。`}</p>
            </>
          )}
          <ListTable
            label={t`信号与后续涨跌`}
            rows={shown}
            rowId={(r) => String(r.bar)}
            maxHeight={232}
            columns={[
              {
                id: 'at',
                label: t`记录时间`,
                width: 163,
                cell: (r) => (
                  <Button size="sm" title={t`定位到这次决策`} onClick={() => pick(r.at)}>
                    {formatDateTime(r.at, zone)}
                  </Button>
                ),
              },
              { id: 'sample', label: t`样本`, width: 56, cell: (r) => (r.holdout ? t`留出` : t`前段`) },
              { id: 'score', label: t`信号值`, width: 71, align: 'end', cell: (r) => number(r.score) },
              {
                id: 'order',
                label: t`下单`,
                width: 70,
                cell: (r) => (r.ordered == null ? '—' : r.ordered ? t`已下单` : t`未下单`),
              },
              {
                id: 'entry',
                label: t`起点价`,
                width: 92,
                align: 'end',
                cell: (r) => (r.outcome ? number(r.outcome.entry) : '—'),
              },
              {
                id: 'exit',
                label: t`终点价`,
                width: 92,
                align: 'end',
                cell: (r) => (r.outcome ? number(r.outcome.exit) : '—'),
              },
              {
                id: 'move',
                label: t`市场涨跌`,
                width: 85,
                align: 'end',
                cell: (r) => (r.outcome ? pct(r.outcome.change) : '—'),
              },
              {
                id: 'result',
                label: t`方向收益`,
                width: 95,
                align: 'end',
                cell: (r) => (r.outcome ? pct(r.outcome.directed) : r.missing === 'gap' ? t`行情有缺口` : t`尚未走完`),
              },
            ]}
          />
        </>
      )}
    </>
  )
}
