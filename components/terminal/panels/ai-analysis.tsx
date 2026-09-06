'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fmtPrice, type Quote } from '@/lib/market-data'
import { getAiAnalysis } from '@/lib/terminal-data'
import { createDataManagementHttpClient, DataManagementHttpError } from '@/lib/data-management-client'
import { isAShareInstrumentCode, type TspSectorKind } from '@/lib/tsp-market-flow'
import {
  initialTspAnalysisState,
  reduceTspAnalysisEvent,
  settleTspAnalysis,
  TSP_ROTATION_ANALYSIS_SOURCE,
  type TspAnalysisResult,
  type TspAnalysisState,
} from '@/lib/tsp-rotation-analysis'
import { PanelShell } from '../panel-shell'
import styles from './ai-analysis.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

const LOOKBACK_DAYS = [7, 12, 20, 30] as const
const DEFAULT_LOOKBACK_DAYS = 12
/** 行业维度的默认层级；概念维度不带层级参数。 */
const INDUSTRY_LEVEL = 1

function formatFetchedAt(value: number | null): string {
  if (value == null) return '—'
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(value)
}

function statusLabel(streaming: boolean, result: TspAnalysisResult | null): string {
  if (streaming) return '分析中'
  if (result === null) return '未分析'
  if (result.status === 'ok') return '已完成'
  if (result.status === 'partial') return '部分数据'
  if (result.status === 'empty') return '暂无内容'
  return '错误'
}

/**
 * 抛出的异常 → 上游报错原因；用户主动中断（AbortError）不算失败，
 * 由 settleTspAnalysis 按"未收到 done"结算。
 */
function failureMessage(error: unknown): string | null {
  if (error instanceof DOMException && error.name === 'AbortError') return null
  if (error instanceof DataManagementHttpError) return error.message
  if (error instanceof Error && error.message.trim().length > 0) return error.message.slice(0, 200)
  return 'TSP 轮动分析请求失败'
}

/**
 * A 股分支：读 TSP 轮动 AI 流式分析。逐事件增量渲染——使用者不必等整段结论生成完；
 * 流结束（正常收尾、抛错、被中断）一律用当时的 state 结算四态，绝不清空已接收内容，
 * 也绝不回落本地 fixture。LLM 调用昂贵，只在用户点击后发起。
 */
function RotationAnalysisBranch({ quote, onClose }: { quote: Quote; onClose?: () => void }) {
  const client = useMemo(() => createDataManagementHttpClient(), [])
  const [kind, setKind] = useState<TspSectorKind>('concept')
  const [days, setDays] = useState<number>(DEFAULT_LOOKBACK_DAYS)
  const [state, setState] = useState<TspAnalysisState | null>(null)
  const [result, setResult] = useState<TspAnalysisResult | null>(null)
  const [streaming, setStreaming] = useState(false)
  const controllerRef = useRef<AbortController | null>(null)
  const runIdRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      // 卸载：中断进行中的分析，并停止一切 setState。
      mountedRef.current = false
      controllerRef.current?.abort()
      controllerRef.current = null
    }
  }, [])

  const run = useCallback(async () => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const runId = runIdRef.current + 1
    runIdRef.current = runId
    let current = initialTspAnalysisState()
    setResult(null)
    setState(current)
    setStreaming(true)

    try {
      const events = await client.streamRotationAnalysis(
        { kind, days, ...(kind === 'industry' ? { level: INDUSTRY_LEVEL } : {}) },
        { signal: controller.signal },
      )
      for await (const event of events) {
        current = reduceTspAnalysisEvent(current, event)
        if (!mountedRef.current || runIdRef.current !== runId) return
        // 每个事件都触发一次渲染：结论逐段可读，不必等流结束。
        setState(current)
      }
    } catch (error: unknown) {
      const message = failureMessage(error)
      if (message !== null && current.failure === null) {
        current = reduceTspAnalysisEvent(current, { type: 'error', message })
      }
    } finally {
      if (mountedRef.current && runIdRef.current === runId) {
        setState(current)
        setResult(settleTspAnalysis(current))
        setStreaming(false)
      }
      if (controllerRef.current === controller) controllerRef.current = null
    }
  }, [client, days, kind])

  // 结算结果优先于流中状态；两者同源，未开始时全部缺席。
  const view = result ?? state
  const text = view?.text ?? ''
  const dropped = view?.dropped ?? 0
  const label = statusLabel(streaming, result)
  const tone = streaming || result === null ? '' : styles[`status-${result.status}`] ?? ''

  return (
    <PanelShell
      icon="neurology"
      title={`AI 分析 · ${quote.symbol}`}
      hint="TSP 轮动 AI"
      onClose={onClose}
      bodyClassName={styles.body}
      headerExtra={<span className={`${styles.statusBadge} ${tone}`}>{label}</span>}
    >
      <div className={`${styles.toolbar} no-drag`}>
        <label className={styles.control}>
          <span>维度</span>
          <select
            value={kind}
            disabled={streaming}
            aria-label="轮动维度"
            onChange={(event) => setKind(event.target.value as TspSectorKind)}
          >
            <option value="concept">概念</option>
            <option value="industry">行业</option>
          </select>
        </label>
        <label className={styles.control}>
          <span>回看</span>
          <select
            value={String(days)}
            disabled={streaming}
            aria-label="回看天数"
            onChange={(event) => setDays(Number(event.target.value))}
          >
            {LOOKBACK_DAYS.map((option) => (
              <option key={option} value={option}>
                {option} 日
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={styles.action}
          onClick={() => {
            if (streaming) controllerRef.current?.abort()
            else void run()
          }}
        >
          {streaming ? '停止' : '生成分析'}
        </button>
      </div>

      <div className={styles.sourceLine}>
        <span>{view?.source ?? TSP_ROTATION_ANALYSIS_SOURCE}</span>
        <span>更新于 {formatFetchedAt(view?.fetchedAt ?? null)}</span>
      </div>

      <div className={styles.reference}>
        <span>
          引用数据：{(view?.dimension ?? kind) === 'industry' ? '行业' : '概念'}轮动矩阵 · 回看{' '}
          {view?.days ?? days} 日
          {view?.level == null ? '' : ` · 层级 ${view.level}`}
        </span>
        {view?.summary != null && <span>矩阵摘要：{view.summary}</span>}
      </div>

      {(dropped > 0 || view?.truncated === true || text.length > 0) && (
        <div className={styles.stats}>
          <span>已接收 {text.length} 字</span>
          {dropped > 0 && <span className={styles.dropped}>已丢弃 {dropped} 条非法分析记录</span>}
          {view?.truncated === true && <span className={styles.dropped}>已达体积上限</span>}
        </div>
      )}

      {result !== null && result.status === 'partial' && result.warning != null && (
        <div className={styles.warning} role="status">
          {result.warning}
        </div>
      )}

      {text.length > 0 && <pre className={styles.text}>{text}</pre>}
      {streaming && <div className={styles.pending}>正在生成轮动 AI 分析…（逐段增量显示）</div>}

      {!streaming && result === null && (
        <div className={styles.state} role="status">
          <span>选择维度与回看天数后点击「生成分析」；LLM 调用较贵，不会自动发起。</span>
        </div>
      )}

      {!streaming && result !== null && result.status === 'empty' && (
        <div className={styles.state} role="status">
          <span>分析未产生内容</span>
          <span>上游流已干净收尾但没有正文，可调整维度或回看天数后重新生成。</span>
        </div>
      )}

      {!streaming && result !== null && result.status === 'error' && (
        <div className={styles.state} role="alert">
          <strong>轮动 AI 分析暂不可用</strong>
          <span>{result.error ?? '分析流中断'}；未显示本地 fixture，数据源恢复后可重新生成。</span>
          <button type="button" className="md-button md-button-tonal" onClick={() => void run()}>
            重试
          </button>
        </div>
      )}
    </PanelShell>
  )
}

/** 非 A 股分支：本地 fixture 评分，显式声明来源与不适用范围，不发起任何请求。 */
function FixtureScoreBranch({ quote, onClose }: { quote: Quote; onClose?: () => void }) {
  const ai = useMemo(() => getAiAnalysis(quote), [quote])
  const bullish = ai.score >= 58
  const bearish = ai.score < 42
  const tone = bullish ? 'value-up' : bearish ? 'value-down' : ''

  return (
    <PanelShell
      icon="neurology"
      title={`AI 分析 · ${quote.symbol}`}
      hint="Neuberg AI"
      status="SYNTHETIC FIXTURE"
      onClose={onClose}
      bodyClassName="ai-body"
    >
      <p className={styles.notApplicable} role="status">
        TSP 轮动 AI 分析不适用于当前交易品种（仅沪、深、北）；以下评分为本地合成 fixture，不是研究数据。
      </p>

      <div className="ai-score-row">
        <div
          className="ai-gauge"
          style={{
            background: `conic-gradient(var(--term-series-accent, var(--md-sys-color-primary)) ${ai.score * 3.6}deg, var(--md-sys-color-surface-variant) 0deg)`,
          }}
        >
          <div className="ai-gauge-inner">
            <span className="md-typescale-headline-small">{ai.score}</span>
            <span className="md-typescale-label-small">评分</span>
          </div>
        </div>
        <div className="ai-verdict">
          <span className={`ai-rating md-typescale-title-medium ${tone}`}>
            {ai.rating}
          </span>
          <span className="md-typescale-body-small ai-target">
            目标价 <b className={tone}>{fmtPrice(ai.target)}</b>
          </span>
        </div>
      </div>

      <p className="ai-summary md-typescale-body-medium">{ai.summary}</p>

      <div className="ai-drivers">
        <span className="ai-drivers-title md-typescale-label-medium">关键因子</span>
        <ul>
          {ai.drivers.map((d, i) => (
            <li key={i} className="md-typescale-body-small">
              <md-icon
                aria-hidden="true"
                class={d.positive ? 'value-up' : 'value-down'}
              >
                {d.positive ? 'trending_up' : 'trending_down'}
              </md-icon>
              <span>{d.label}</span>
            </li>
          ))}
        </ul>
      </div>

      <p className="ai-disclaimer md-typescale-label-small">
        AI 生成内容，仅供参考，不构成投资建议。
      </p>
    </PanelShell>
  )
}

export function AiAnalysisPanel({
  quote,
  onClose,
}: {
  quote: Quote
  onClose?: () => void
}) {
  // A 股门控：沪、深、北交易品种接 TSP 轮动 AI 分析；其余显式不适用并保留 fixture 评分。
  return isAShareInstrumentCode(quote.symbol) ? (
    <RotationAnalysisBranch quote={quote} onClose={onClose} />
  ) : (
    <FixtureScoreBranch quote={quote} onClose={onClose} />
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const AI_ANALYSIS_SPEC: PanelSpec<'ai'> = {
  type: 'ai',
  component: AiAnalysisPanel,
  meta: {
    label: 'AI 分析',
    icon: 'neurology',
    w: 3,
    h: 13,
    minW: 3,
    minH: 8,
    lane: { tier: 'SLOW', transport: 'query', mode: 'PARTIAL' },
  },
  commands: ['AI'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
