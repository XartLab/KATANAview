// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// Copyright (c) 2026 Curry，见 LICENSE-katanaui。
// #3029，组件用法取自 XartLab/KatanaUI v0.8.0 packages/react/gallery/usage 下的
// AiToolCallUsage、JsonViewerUsage、CodeBlockUsage（MIT，2026-12-23 读取）。
import { AiToolCall, Button, CodeBlock, JsonViewer } from '@katana-ui/react'
import { useState } from 'react'
import './wave-ai.css'

// 沿用 src/panels/alice-session/chat-items.test.ts 的查询场景。原文保留工具返回的空白和换行。
const raw = `{
  "ok": true,
  "symbol": "600519.XSHG",
  "tables": [
    { "dataset": "cn.limitUp", "source": { "provider": "eastmoney" } },
    { "dataset": "cn.dragonTiger", "source": { "provider": "eastmoney" } }
  ],
  "skipped": [
    { "dataset": "cn.news", "why": "external" }
  ]
}`
const result = JSON.parse(raw)

// src/analysis/script/agent-guide.ts 的 EMA 示例。白板只展示源码。
const source = `let ema: f64 = NaN
export function onBar(
  time: f64, open: f64, high: f64,
  low: f64, close: f64, volume: f64
): void {
  const k = 2.0 / (input(0) + 1.0)
  ema = isNaN(ema) ? close
    : close * k + ema * (1.0 - k)
  out(0, ema)
}`

function ToolResult() {
  const [showRaw, setShowRaw] = useState(false)
  return (
    <>
      <div className="wave-ai-result">
        <span>{result.symbol}</span>
        <Button size="sm" variant="ghost" onClick={() => setShowRaw(!showRaw)}>
          {showRaw ? '查看结构' : '查看原文'}
        </Button>
      </div>
      <div hidden={showRaw}>
        <JsonViewer
          label="工具调用结果"
          value={result}
          labels={{
            search: '在 JSON 里查找',
            matches: (count) => (count === 0 ? '没有命中' : `${count} 处命中`),
            more: (count) => `还有 ${count} 项`,
          }}
        />
      </div>
      {showRaw && <pre className="wave-ai-raw">{raw}</pre>}
    </>
  )
}

export function WaveAi({ id }: { id: string }) {
  if (id !== 'next-ai') return null
  return (
    <div className="wave-ai">
      <AiToolCall
        name="datasets_lookup"
        status="success"
        defaultOpen
        summary={`${result.tables.length} 张表有 · ${result.skipped.length} 张没扫`}
        labels={{
          status: { pending: '排队', running: '运行中', success: '完成', error: '失败' },
          args: '参数',
          result: '结果',
        }}
        args={'{ "args": ["600519"] }'}
        result={<ToolResult />}
      />
      <details open>
        <summary>指标脚本 · EMA 20 · 叠在主图上</summary>
        <CodeBlock code={source} language="ts" filename="ema.ts" labels={{ copy: '复制源码', copied: '已复制' }} />
      </details>
    </div>
  )
}
