// SPDX-License-Identifier: AGPL-3.0-only
import { Popover } from '@base-ui/react/popover'
import { Trans, useLingui } from '@lingui/react/macro'
import { ChevronRight } from 'lucide-react'
import type { CSSProperties } from 'react'
import { TraceDetail } from './TraceDetail'
import { formatDuration, labelSide, spanEnd, type TraceRowModel } from './trace-layout'

// 时间线的一行（#1068）：左列是树（展开箭头、名字、来源灰字），右列是时间轴上的一条（点开详情）。行 32px，条 16px、子级 12px，
// 模型 series-1、工具 ink-300、等待点阵、失败 signal-red；父到子的交接线 line-200。尺寸与状态色取自规格 #1067，
// 信息结构照 kobra.systems/components/trace-waterfall（2026-10-26 实测，只看量，不搬代码）。

const TRACE_ROW_PX = 32

export function TraceRow({
  row,
  origin,
  axis,
  now,
  collapsed,
  onToggle,
}: {
  row: TraceRowModel
  /** 时间域的起点；没有任何带时间的 span 时是 null。 */
  origin: number | null
  /** 时轴长度（毫秒）。 */
  axis: number
  now: number
  collapsed: boolean
  onToggle: (id: string) => void
}) {
  const { t } = useLingui()
  const { span, depth, hasChildren, fromParent } = row
  const end = spanEnd(span, now)
  const timed = span.startedAt !== null && end !== null && origin !== null && axis > 0
  const start = timed ? ((span.startedAt! - origin) / axis) * 100 : 0
  const stop = timed ? ((end - origin) / axis) * 100 : 0
  const width = Math.max(stop - start, 0)
  const name = span.name || (span.kind === 'model' ? t`模型` : span.kind)
  const state = span.status === 'running' ? t`进行中` : span.status === 'failed' ? t`失败` : t`完成`
  const duration = timed ? formatDuration(end - span.startedAt!) : null
  const label = duration === null ? null : span.status === 'failed' ? `${duration} · ${state}` : duration
  const side = labelSide(start, stop, label?.length ?? 0)
  const barLabel = duration === null ? t`${name}，${state}，无时间` : t`${name}，${state}，${duration}`
  return (
    <div
      className={`kc-trace-row${depth > 0 ? ' is-child' : ''}`}
      data-trace-row=""
      data-kind={span.kind}
      data-status={span.status}
    >
      <div className="kc-trace-name" style={{ paddingLeft: 8 + depth * 14 }}>
        {hasChildren ? (
          <button
            type="button"
            className="kc-trace-toggle"
            aria-expanded={!collapsed}
            aria-label={collapsed ? t`展开 ${name}` : t`收起 ${name}`}
            onClick={() => onToggle(span.id)}
          >
            <ChevronRight aria-hidden="true" />
          </button>
        ) : (
          <span className="kc-trace-toggle-gap" aria-hidden="true" />
        )}
        <strong>{name}</strong>
        {span.source && <span className="kc-trace-source">{span.source}</span>}
      </div>
      <div className="kc-trace-lane">
        <Popover.Root>
          {timed ? (
            <>
              {fromParent > 0 && (
                <i
                  className="kc-trace-handoff"
                  aria-hidden="true"
                  style={{ left: `${start}%`, height: fromParent * TRACE_ROW_PX } as CSSProperties}
                />
              )}
              <Popover.Trigger
                className="kc-trace-bar"
                aria-label={barLabel}
                data-trace-bar=""
                style={{ left: `${start}%`, width: `${width}%` }}
              />
              <span
                className={`kc-trace-label is-${side}`}
                aria-hidden="true"
                style={
                  side === 'right' ? { left: `${stop}%` } : { right: `${100 - (side === 'inside' ? stop : start)}%` }
                }
              >
                {label}
              </span>
            </>
          ) : (
            <Popover.Trigger className="kc-trace-notime" aria-label={barLabel}>
              <Trans>无时间</Trans>
            </Popover.Trigger>
          )}
          <Popover.Portal>
            <Popover.Positioner className="kc-menu-positioner" side="bottom" align="start" sideOffset={6}>
              <Popover.Popup className="k-pop kc-trace-pop" aria-label={name}>
                <TraceDetail span={span} origin={origin} now={now} />
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      </div>
    </div>
  )
}
