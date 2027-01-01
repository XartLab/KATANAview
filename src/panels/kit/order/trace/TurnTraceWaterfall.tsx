// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { TraceWaterfall as KatanaTrace, type TraceSpan as Step } from '@katana-ui/react/blocks'
import { Lcd } from '../../../../ui/Lcd'
import { TraceDetail } from './TraceDetail'
import { formatDuration, growAxis, summarize, traceDomain } from './trace-layout'
import type { TraceSpan } from './trace-spans'

// #2997，XartLab/KatanaUI trace-waterfall（MIT，2026-12-23）从本轮起点计时。
// 缺时间戳的步骤单列，不能给它们虚构起点。父级缺时间时，有时间的子步骤仍挂在本轮下。
function timedSteps(spans: readonly TraceSpan[], origin: number, kinds: Record<string, string>, failed: string) {
  const steps = new Map<string, Step & { children: Step[] }>()
  for (const span of spans) {
    if (span.startedAt === null) continue
    steps.set(span.id, {
      id: span.id,
      kind: span.kind,
      name: span.name || kinds[span.kind],
      status: span.status,
      start: span.startedAt - origin,
      ...(span.endedAt !== undefined && { end: span.endedAt - origin }),
      ...(span.source && { detail: span.source }),
      ...(span.status === 'failed' && { metric: failed }),
      children: [],
    })
  }
  const roots: Step[] = []
  for (const span of spans) {
    const step = steps.get(span.id)
    if (!step) continue
    const parent = span.parentId === undefined ? undefined : steps.get(span.parentId)
    if (parent && parent !== step) parent.children.push(step)
    else roots.push(step)
  }
  return roots
}

export function TurnTraceWaterfall({ spans, now, title }: { spans: readonly TraceSpan[]; now: number; title?: string }) {
  const { t } = useLingui()
  const [openId, setOpenId] = useState<string | null>(null)
  const selected = spans.find((span) => span.id === openId && span.startedAt !== null)
  const kinds: Record<string, string> = {
    turn: t`这一轮`,
    model: t`模型`,
    tool: t`工具`,
    wait: t`等待`,
    handoff: t`交接`,
  }
  const status = { running: t`进行中`, done: t`完成`, failed: t`失败` }
  const [grown, setGrown] = useState(0)
  const live = spans.some((span) => span.startedAt !== null && span.status === 'running')
  const domain = traceDomain(spans, now)
  const needed = domain ? domain.end - domain.start : 0
  // 实时时时轴只放大不缩小；调整放在渲染里（由 props 推导的状态），收尾时回到正好装下。
  const target = live ? growAxis(grown, needed) : grown
  if (target !== grown) setGrown(target)
  const axis = domain === null ? 0 : live ? target : Math.max(needed, 100)

  const summary = summarize(spans, now)
  const untimed = spans.filter((span) => span.startedAt === null)
  const heading = title ?? t`运行时间线`
  return (
    <section className="kc-trace" aria-label={heading}>
      <div className="kc-trace-summary">
        <Lcd fill label={t`时长`} value={summary.duration === null ? null : formatDuration(summary.duration)} />
        <Lcd fill label={t`模型调用`} value={String(summary.models)} />
        <Lcd fill label={t`工具调用`} value={String(summary.tools)} />
        <Lcd fill label={t`错误`} value={String(summary.errors)} tone={summary.errors > 0 ? 'down' : 'neutral'} />
      </div>
      {spans.length === 0 && (
        <p className="kc-trace-empty" role="status">
          <Trans>这一轮还没有可画的步骤。</Trans>
        </p>
      )}
      {domain && (
        <KatanaTrace
          root={{
            id: 'turn',
            kind: 'turn',
            name: kinds.turn,
            status: live
              ? 'running'
              : spans.some((span) => span.startedAt !== null && span.status === 'failed')
                ? 'failed'
                : 'done',
            start: 0,
            end: needed,
            children: timedSteps(spans, domain.start, kinds, status.failed),
          }}
          title={heading}
          label={heading}
          now={live ? now - domain.start : undefined}
          minRange={axis}
          formatMs={formatDuration}
          openId={openId}
          onOpenChange={setOpenId}
          labels={{
            status,
            slowest: t`最慢`,
            kind: (kind) => kinds[kind] ?? kind,
            name: t`步骤`,
            duration: t`耗时`,
            metric: t`结果`,
            start: t`相对开始`,
            detail: t`来源`,
            error: t`错误`,
            details: t`这一步的详情`,
          }}
        />
      )}
      {selected && <TraceDetail key={selected.id} span={selected} />}
      {untimed.map((span) => (
        <details key={span.id}>
          <summary>
            {span.name || kinds[span.kind]}
            {span.source && ` · ${span.source}`} · {status[span.status]} · <Trans>无时间</Trans>
          </summary>
          <TraceDetail span={span} />
        </details>
      ))}
    </section>
  )
}
