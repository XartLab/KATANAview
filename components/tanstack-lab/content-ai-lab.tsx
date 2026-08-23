'use client'

import { useMemo, useState } from 'react'
import { fetchServerSentEvents, useChat } from '@tanstack/ai-react'
import { barY, defineChart } from '@tanstack/charts'
import { Chart } from '@tanstack/charts/react'
import { scaleBand } from '@tanstack/charts/scales/band'
import { scaleLinear } from '@tanstack/charts/scales/linear'
import { highlightToHtml } from '@tanstack/highlight'
import { Markdown } from '@tanstack/markdown/react'
import { LabErrorBoundary, ProductCard } from './product-card'
import styles from './tanstack-lab.module.css'

const chartRows = [
  { lane: 'LIVE', latency: 18 },
  { lane: 'STALE', latency: 42 },
  { lane: 'REPLAY', latency: 27 },
  { lane: 'FIXTURE', latency: 11 },
] as const

const latencyChart = defineChart({
  marks: [
    barY(chartRows, {
      x: 'lane',
      y: 'latency',
      fill: '#7de2c5',
    }),
  ],
  x: { scale: () => scaleBand().padding(0.24) },
  y: { scale: scaleLinear, nice: true, grid: true, axis: { label: 'ms' } },
})

const markdownSource = `### Provenance contract

- **kd-feed** remains the only hot-market clock.
- The lab renders deterministic content with \`@tanstack/markdown\`.
`
const codeSource = `type Provenance = 'LIVE' | 'STALE' | 'REPLAY'\nconst source: Provenance = 'REPLAY'`

function ChartsCard() {
  return (
    <ProductCard
      name="Charts"
      maturity="pre-alpha 0.14"
      status="ready"
      evidence={`React adapter 已把 ${chartRows.length} 条确定性 provenance 延迟记录编译为 SVG chart。`}
    >
      <div className={styles.chartHost} data-testid="charts-output">
        <Chart definition={latencyChart} height={220} initialWidth={560} ariaLabel="数据来源通道延迟" />
      </div>
    </ProductCard>
  )
}

function MarkdownCard() {
  return (
    <ProductCard
      name="Markdown"
      maturity="v0"
      status="ready"
      evidence="React adapter 已把确定性 Markdown 解析为可访问内容树。"
    >
      <div className={styles.markdown} data-testid="markdown-output"><Markdown>{markdownSource}</Markdown></div>
    </ProductCard>
  )
}

function HighlightCard() {
  const html = useMemo(() => highlightToHtml(codeSource, { lang: 'ts' }), [])
  return (
    <ProductCard
      name="Highlight"
      maturity="v0"
      status={html.includes('th-') ? 'ready' : 'error'}
      evidence="TypeScript 代码已同步 token 化为转义后的语义 HTML；未执行源码。"
    >
      <pre className={styles.code} data-testid="highlight-output"><code dangerouslySetInnerHTML={{ __html: html }} /></pre>
    </ProductCard>
  )
}

function AiCard() {
  const [input, setInput] = useState('验证 compatibility transport')
  const connection = useMemo(() => fetchServerSentEvents('/api/tanstack-ai'), [])
  const { messages, sendMessage, isLoading, error, status } = useChat({ connection })
  const transcript = messages.flatMap((message) => message.parts)
    .filter((part) => part.type === 'text')
    .map((part) => part.content)
    .join('\n')

  return (
    <ProductCard
      name="AI"
      maturity="RC / pre-1.0"
      status={error ? 'error' : isLoading ? 'pending' : 'ready'}
      evidence="@tanstack/ai-react 正在消费服务端 AG-UI/SSE；此端点只验证协议，不调用或冒充模型推理。"
    >
      <div className={styles.stack}>
        <div className={styles.aiTranscript} data-testid="ai-transcript" aria-live="polite">
          {transcript || '尚未发送。服务端不会读取浏览器密钥，也不会生成模型答案。'}
        </div>
        {error ? <p role="alert" className={styles.errorText}>{error.message}</p> : null}
        <div className={styles.row}>
          <input aria-label="AI compatibility message" className={styles.input} value={input} onChange={(event) => setInput(event.target.value)} />
          <button
            className={styles.button}
            type="button"
            disabled={!input.trim() || isLoading}
            onClick={() => void sendMessage(input)}
          >
            {isLoading ? '协议流传输中…' : '验证协议边界'}
          </button>
        </div>
        <span className={styles.muted}>client status: {status} · inference: disabled</span>
      </div>
    </ProductCard>
  )
}

function DevtoolsCard() {
  const isDevelopment = process.env.NODE_ENV === 'development'
  return (
    <ProductCard
      name="Devtools"
      maturity="pre-1.0 / dev-only"
      status={isDevelopment ? 'ready' : 'pending'}
      evidence={isDevelopment ? '统一 TanStack Devtools 与 Query panel 已在客户端 Provider 中挂载。' : '生产环境分支已排除 Devtools 交互面，未宣称运行中。'}
    >
      <p className={styles.output}>{isDevelopment ? '开发模式：使用页面右下角触发器检查 Query cache。' : '生产模式：无 Devtools 触发器、面板或用户交互。'}</p>
    </ProductCard>
  )
}

export function ContentAiLab() {
  return (
    <div className={styles.grid}>
      <LabErrorBoundary label="Charts"><ChartsCard /></LabErrorBoundary>
      <LabErrorBoundary label="Markdown"><MarkdownCard /></LabErrorBoundary>
      <LabErrorBoundary label="Highlight"><HighlightCard /></LabErrorBoundary>
      <LabErrorBoundary label="AI"><AiCard /></LabErrorBoundary>
      <LabErrorBoundary label="Devtools"><DevtoolsCard /></LabErrorBoundary>
    </div>
  )
}
