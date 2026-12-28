// SPDX-License-Identifier: AGPL-3.0-only
// #2997，取自 XartLab/KatanaUI packages/react/gallery/usage 的 StrategyReportUsage 与 TraceWaterfallUsage
// （MIT，见 LICENSE-katanaui，2026-12-23）。白板只挂有交易的原例。
import { spanEnd, StrategyReport, TraceWaterfall, type TraceSpan } from '@katana-ui/react/blocks'
import { benchmark, CAPITAL, DEMO_TRADES, FORMAT, LABELS, PROPERTIES } from './gallery/usage/StrategyReportUsage'
import { TRACE } from './gallery/usage/TraceWaterfallUsage'

// 照 src/panels/alice-session/TurnTrace.tsx 展示一轮工具调用和模型回复。耗时均为白板演示值。
const toolEnd = spanEnd(TRACE)
const replyEnd = toolEnd + 320
const turn: TraceSpan = {
  id: 'turn',
  name: '查询 000001.SZ 日 K',
  kind: 'turn',
  start: TRACE.start,
  end: replyEnd,
  metric: '1 次调用',
  children: [
    {
      id: 'tool',
      name: '调用行情工具',
      kind: 'tool',
      start: TRACE.start,
      end: toolEnd,
      detail: TRACE.name,
      metric: TRACE.metric,
      children: [TRACE],
    },
    {
      id: 'reply',
      name: '生成回复',
      kind: 'model',
      start: toolEnd,
      end: replyEnd,
      detail: '首次请求超时，重试后已取得日 K 线',
    },
  ],
}

const kinds: Record<string, string> = {
  turn: '这一轮',
  tool: '工具',
  model: '模型',
  request: '请求',
  cache: '缓存',
  fetch: '抓取',
  retry: '重试',
  wait: '等待',
  parse: '解析',
}

export function WaveReport({ id }: { id: string }) {
  if (id === 'wave-report')
    return (
      <StrategyReport
        trades={DEMO_TRADES}
        initialCapital={CAPITAL}
        benchmark={benchmark}
        properties={PROPERTIES}
        format={FORMAT}
        labels={LABELS}
        badge="演示数据"
      />
    )
  if (id === 'wave-trace')
    return (
      <TraceWaterfall
        root={turn}
        title="AI 执行时间线（示例）"
        label="这一轮的时间线"
        defaultOpenId="tool"
        formatMs={(ms) => `${Math.round(ms)} ms`}
        labels={{
          status: { running: '运行中', done: '完成', failed: '失败' },
          slowest: '最慢',
          kind: (kind) => kinds[kind] ?? kind,
          name: '步骤',
          duration: '耗时',
          metric: '结果',
          start: '开始',
          detail: '说明',
          error: '错误',
          details: '这一步的详情',
        }}
      />
    )
  return null
}
