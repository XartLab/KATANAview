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
import { Segmented } from '../../../ui/Segmented'
import { StatStrip } from '../../../ui/StatStrip'
import { ListTable } from '../../kit/table/ListTable'
import { signalsIn, signalSpan, evaluateSignals, type Signal } from './signal-review'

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
  const decisions = signalsIn(from, to, row?.decisions ?? [], [])
  const answers = signalsIn(from, to, [], strategy?.aiAnswers ?? [])
  if (!decisions.length && !answers.length)
    return (
      <p role="status" className="kc-tl-note">{t`这段没有带方向的信号，扩大时段或切换实例。不会用成交方向补信号。`}</p>
    )
  const useAnswers = !!answers.length && (!decisions.length || source === 'answers')
  const instrument = useAnswers ? strategy?.instrumentId : row?.symbols.length === 1 ? row.symbols[0] : null
  const signals = useAnswers ? answers : decisions
  const ambiguous =
    !useAnswers && new Set(row?.spans.filter((s) => s.since <= to && s.until >= from).map((s) => s.account)).size > 1
  return (
    <>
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
      {!instrument || ambiguous ? (
        <p role="status" className="kc-tl-note">{t`记录无法确定唯一账户和品种，请缩小时段或选择单品种实例。`}</p>
      ) : (
        <ReturnTable
          symbol={symbolRef(instrument)}
          signals={signals}
          to={to}
          pick={pick}
          label={useAnswers ? t`模型回答` : t`策略权重`}
        />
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
  const span = signalSpan(signals, to, minutes)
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
  const shown = (onlyHeld ? rows.filter((r) => r.holdout) : rows).reverse()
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
        <Button size="sm" aria-pressed={onlyHeld} onClick={() => setOnlyHeld(!onlyHeld)}>{t`只看留出段`}</Button>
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
