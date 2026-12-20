// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { useState, type CSSProperties } from 'react'
import { Lcd } from '../../../../ui/Lcd'
import { TraceRow } from './TraceRow'
import { axisTicks, flattenSpans, formatDuration, growAxis, summarize, tickLabel, traceDomain } from './trace-layout'
import type { TraceSpan } from './trace-spans'

// 运行时间线（#1068，规格 #1067 一）：一次 Agent 回合或一次运行的所有 span 排在同一条时间轴上，点一条看详情。
// 数据驱动、不碰网络：输入是 span 数组和「现在」，没有数据画空态。参照 kobra.systems/components/trace-waterfall（2026-10-26 实测，
// 只看量，不搬代码）：汇总条在上，左列树右列时间轴，刻度加竖向网格，now 是一条贯穿的竖线。我们没有 token 与费用，不画，也不留占位。
// 实时：还在跑的 span 右端跟 now；时轴不够长时按 1.25 倍扩，条与读数的位置变化用 gentle 过渡补平（trace.css），不跳。
// 只有还在跑的这一轮画 now 线（整个面板唯一的发光体），结束的轮不画。

/** 左列的宽度（px），overlay 的网格线从它右边开始。 */
const TRACE_NAME_PX = 144

export function TraceWaterfall({ spans, now, title }: { spans: readonly TraceSpan[]; now: number; title?: string }) {
  const { t } = useLingui()
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const [grown, setGrown] = useState(0)
  const live = spans.some((span) => span.status === 'running')
  const domain = traceDomain(spans, now)
  const needed = domain ? domain.end - domain.start : 0
  // 实时时时轴只放大不缩小；调整放在渲染里（由 props 推导的状态），收尾时回到正好装下。
  const target = live ? growAxis(grown, needed) : grown
  if (target !== grown) setGrown(target)
  const axis = domain === null ? 0 : live ? target : Math.max(needed, 100)

  const rows = flattenSpans(spans, collapsed)
  const summary = summarize(spans, now)
  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const at = (ms: number) => (axis > 0 ? `${(ms / axis) * 100}%` : '0%')

  return (
    <section className="kc-trace" aria-label={title ?? t`运行时间线`}>
      <div className="kc-trace-summary">
        <Lcd fill label={t`时长`} value={summary.duration === null ? null : formatDuration(summary.duration)} />
        <Lcd fill label={t`模型调用`} value={String(summary.models)} />
        <Lcd fill label={t`工具调用`} value={String(summary.tools)} />
        <Lcd fill label={t`错误`} value={String(summary.errors)} tone={summary.errors > 0 ? 'down' : 'neutral'} />
      </div>
      {rows.length === 0 ? (
        <p className="kc-trace-empty" role="status">
          <Trans>这一轮还没有可画的步骤。</Trans>
        </p>
      ) : (
        <div className="kc-trace-body" style={{ '--trace-name': `${TRACE_NAME_PX}px` } as CSSProperties}>
          <div className="kc-trace-ticks" aria-hidden="true">
            {axis > 0 &&
              axisTicks(axis).map((tick) => (
                <span key={tick} style={{ left: at(tick) }}>
                  {tickLabel(tick)}
                </span>
              ))}
          </div>
          <div className="kc-trace-rows" role="group" aria-label={t`步骤`}>
            <div className="kc-trace-overlay" aria-hidden="true">
              {axis > 0 &&
                axisTicks(axis).map((tick) => <i key={tick} className="kc-trace-grid" style={{ left: at(tick) }} />)}
              {live && domain && <i className="kc-trace-now" style={{ left: at(now - domain.start) }} />}
            </div>
            {rows.map((row) => (
              <TraceRow
                key={row.span.id}
                row={row}
                origin={domain?.start ?? null}
                axis={axis}
                now={now}
                collapsed={collapsed.has(row.span.id)}
                onToggle={toggle}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
