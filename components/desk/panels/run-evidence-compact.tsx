'use client'

// RunEvidenceCompact —— 紧凑运行证据流。
// 每次数据源推进若干 seq，对当前标的执行规则并记录带 seq/时延 的证据条目（可复现、可审计）。
import { useEffect, useRef, useState } from 'react'
import { useKdFeed, usePanelSymbol } from '@/lib/kd-feed/provider'
import type { PanelComponentProps } from '@/lib/panel-sdk/types'
import type { OrderbookMsg, QuoteMsg } from '@/lib/kd-feed/types'

interface Evidence {
  seq: number
  ts: number
  rule: string
  detail: string
  verdict: 'pass' | 'fail' | 'watch'
  latencyMs: number
}

const RULES = [
  { id: 'mom', label: '动量 · 日内涨跌' },
  { id: 'imb', label: '盘口失衡' },
  { id: 'range', label: '区间位置' },
]

export function RunEvidenceCompact({ params }: PanelComponentProps) {
  const symbol = usePanelSymbol(params.symbol as string | undefined)
  const { source } = useKdFeed()
  const [log, setLog] = useState<Evidence[]>([])
  const quoteRef = useRef<QuoteMsg | null>(null)
  const bookRef = useRef<OrderbookMsg | null>(null)
  const lastRunSeq = useRef(0)
  const ruleCursor = useRef(0)

  useEffect(() => {
    setLog([])
    lastRunSeq.current = 0
    const unsubQ = source.subscribe({ channel: 'quote', symbol }, (m) => {
      quoteRef.current = m
    })
    const unsubB = source.subscribe({ channel: 'orderbook.l2', symbol }, (m) => {
      bookRef.current = m
    })
    const unsubS = source.subscribe({ channel: 'source.status' }, (s) => {
      if (s.seq - lastRunSeq.current < 3) return
      lastRunSeq.current = s.seq
      const q = quoteRef.current
      const b = bookRef.current
      if (!q) return

      const rule = RULES[ruleCursor.current % RULES.length]
      ruleCursor.current++
      let detail = ''
      let verdict: Evidence['verdict'] = 'watch'
      if (rule.id === 'mom') {
        detail = `涨跌 ${q.changePct.toFixed(2)}%`
        verdict = q.changePct > 0.15 ? 'pass' : q.changePct < -0.15 ? 'fail' : 'watch'
      } else if (rule.id === 'imb') {
        const imb = b?.imbalance ?? 0
        detail = `失衡 ${(imb * 100).toFixed(0)}%`
        verdict = imb > 0.15 ? 'pass' : imb < -0.15 ? 'fail' : 'watch'
      } else {
        const pos = q.high > q.low ? (q.last - q.low) / (q.high - q.low) : 0.5
        detail = `区间位 ${(pos * 100).toFixed(0)}%`
        verdict = pos > 0.7 ? 'pass' : pos < 0.3 ? 'fail' : 'watch'
      }

      setLog((prev) =>
        [
          {
            seq: s.seq,
            ts: s.clock,
            rule: rule.label,
            detail,
            verdict,
            latencyMs: s.latencyMs,
          },
          ...prev,
        ].slice(0, 50),
      )
    })
    return () => {
      unsubQ()
      unsubB()
      unsubS()
    }
  }, [source, symbol])

  const verdictLabel = { pass: '通过', fail: '否决', watch: '观察' }

  return (
    <div className="dk-body dk-scroll run-evidence">
      <div className="ev-head">
        <span className="sym-code">{symbol}</span>
        <span className="ev-sub">规则运行证据 · seq 标记</span>
      </div>
      <ul className="ev-list">
        {log.length === 0 && <li className="dk-empty">采集证据中…</li>}
        {log.map((e, i) => (
          <li key={`${e.seq}-${i}`} className={`ev-item verdict-${e.verdict}`}>
            <span className="ev-seq mono">#{e.seq}</span>
            <div className="ev-body">
              <span className="ev-rule">{e.rule}</span>
              <span className="ev-detail mono">{e.detail}</span>
            </div>
            <span className={`ev-verdict verdict-${e.verdict}`}>{verdictLabel[e.verdict]}</span>
            <span className="ev-lat mono dim">{e.latencyMs}ms</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
