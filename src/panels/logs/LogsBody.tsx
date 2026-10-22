// SPDX-License-Identifier: AGPL-3.0-only
import { useVirtualizer } from '@tanstack/react-virtual'
import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { LEVEL_NAMES, log, sourceLabel, type LogEntry, type LogLevel } from '../../logging/log'
import { Button } from '../../ui/Button'
import { formatTime } from '../../time/format'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { ROW_HEIGHT, addedAbove, visibleRows } from './logs-view'
import { useDisplayZone } from '../../time/use-display-zone'

// 日志面板主体：Time（最新的在前）、Source、Message 三列，一行一条，按级别着色（照 ATAS X 8.0.15 Menu › Help › Logs，
// 2026-10-11 实测，#232）。行多时只画看得见的那一段（@tanstack/react-virtual，行高固定）。
// 自动滚动开着：新行来了回到最上面看最新的；关着：视线停在原来看的那几行上，新行在上面堆着，要看自己往上滚。
// 颜色之外每行带级别的字（读屏用），整行的 title 是完整的消息。

export function LogsBody({ ctx }: { ctx: PanelContext }) {
  const entries = useSyncExternalStore(log.subscribe, log.entries, log.entries)
  const levelKey = (ctx.settings.levels as string[]).join(',')
  const source = String(ctx.settings.source)
  const query = String(ctx.settings.query)
  const autoScroll = ctx.settings.autoScroll === true
  const rows = useMemo(
    () => visibleRows(entries, { levels: levelKey.split(','), source, query }),
    [entries, levelKey, source, query],
  )

  if (entries.length === 0)
    return (
      <PanelState title="还没有日志">
        <p>软件里发生的事记在这里：连接、告警、工作区、Agent 动作和出错。只存在内存里，关掉页面就没了，要留就导出。</p>
      </PanelState>
    )
  if (rows.length === 0)
    return (
      <PanelState
        title="没有符合条件的日志"
        actions={<Button onClick={() => ctx.dispatch({ type: 'resetTab', tab: 'view' })}>清除筛选</Button>}
      >
        <p>一共 {entries.length} 条，被级别、来源或搜索筛掉了。</p>
      </PanelState>
    )

  return <LogList rows={rows} autoScroll={autoScroll} />
}

function LogList({ rows, autoScroll }: { rows: readonly LogEntry[]; autoScroll: boolean }) {
  useDisplayZone()
  const scroller = useRef<HTMLDivElement>(null)
  const newest = useRef<number | null>(null)
  // initialRect：没量到滚动区之前（第一帧、服务端渲染）按 20 行高估，量到以后以真实高度为准。
  // 返回的函数不能被 React Compiler 记忆化，只在这个组件里用，不传给别的记忆化组件。
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    initialRect: { width: 0, height: ROW_HEIGHT * 20 },
    getItemKey: (index) => rows[index].id,
  })

  // 行变了之后摆好视线：原来最上面那一行还在，就按它上面多出来的行数挪；不在了（筛选变了）回到最上面。
  useLayoutEffect(() => {
    const element = scroller.current
    const previous = newest.current
    const top = rows[0]?.id ?? null
    newest.current = top
    if (!element || top === previous) return
    const added = addedAbove(rows, previous)
    if (autoScroll || added === null) element.scrollTop = 0
    else element.scrollTop += added * ROW_HEIGHT
  }, [rows, autoScroll])

  return (
    <div className="kc-logs" role="table" aria-label="日志" aria-rowcount={rows.length + 1}>
      <div className="kc-logs-head" role="row" aria-rowindex={1}>
        <span role="columnheader">时间</span>
        <span role="columnheader">来源</span>
        <span role="columnheader">消息</span>
      </div>
      <div ref={scroller} className="kc-logs-scroll" role="rowgroup">
        <div className="kc-logs-rows" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((item) => {
            const row = rows[item.index]
            return (
              <div
                key={row.id}
                role="row"
                aria-rowindex={item.index + 2}
                className={`kc-logs-row is-${row.level}`}
                data-level={row.level}
                title={row.message}
                style={{ top: item.start, height: ROW_HEIGHT }}
              >
                <span role="cell" className="kc-logs-time">
                  {formatTime(row.at, true)}
                </span>
                <span role="cell" className="kc-logs-source">
                  {sourceLabel(row.source)}
                </span>
                <span role="cell" className="kc-logs-message">
                  <span className="kc-visually-hidden">{LEVEL_NAMES[row.level as LogLevel]}：</span>
                  {row.message}
                </span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
