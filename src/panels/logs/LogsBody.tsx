// SPDX-License-Identifier: AGPL-3.0-only
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@katana-ui/react'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { LEVEL_NAMES, log, sourceLabel, type LogEntry, type LogLevel } from '../../logging/log'
import { Button } from '../../ui/Button'
import { formatTime } from '../../time/format'
import { askAgent, askAgentEntry, isAskAgentKey, panelQuestion } from '../kit/ask-agent'
import { registerDragSource } from '../kit/agent-drag-source'
import { usePanelHost } from '../kit/host'
import { MenuEntries } from '../kit/toolbar/MenuEntries'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { FeedSummary } from './FeedSummary'
import { logAskText } from './logs-ask'
import { ROW_HEIGHT, addedAbove, visibleRows } from './logs-view'
import { useDisplayZone } from '../../time/use-display-zone'

// 日志面板主体：Time（最新的在前）、Source、Message 三列，一行一条，按级别着色（照 ATAS X 8.0.15 Menu › Help › Logs，
// 2026-10-11 实测，#232）。行多时只画看得见的那一段（@tanstack/react-virtual，行高固定）。
// 自动滚动开着：新行来了回到最上面看最新的；关着：视线停在原来看的那几行上，新行在上面堆着，要看自己往上滚。
// 颜色之外每行带级别的字（读屏用），整行的 title 是完整的消息。

// 顶上一条「行情源」摘要（FeedSummary，#1666），下面是日志。
export function LogsBody({ ctx }: { ctx: PanelContext }) {
  return (
    <div className="kc-logs-frame">
      <FeedSummary ctx={ctx} />
      <LogsContent ctx={ctx} />
    </div>
  )
}

function LogsContent({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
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
      <PanelState title={t`还没有日志`}>
        <p>{t`记录在这里：连接、提醒、工作区、Agent 动作和出错；只存内存，关页就没了，要留就导出`}</p>
      </PanelState>
    )
  if (rows.length === 0)
    return (
      <PanelState
        title={t`没有符合条件的日志`}
        actions={<Button onClick={() => ctx.dispatch({ type: 'resetTab', tab: 'view' })}>{t`清除筛选`}</Button>}
      >
        <p>{t`${plural(entries.length, { other: '一共 # 条' })}，被级别、来源或搜索筛掉了。`}</p>
      </PanelState>
    )

  return <LogList ctx={ctx} rows={rows} autoScroll={autoScroll} />
}

function LogList({ ctx, rows, autoScroll }: { ctx: PanelContext; rows: readonly LogEntry[]; autoScroll: boolean }) {
  const { t } = useLingui()
  useDisplayZone()
  const host = usePanelHost()
  // 选中的一行（点一下选中，再点取消不做；「问 Agent」取它）。右键落在哪一行就选哪一行。
  const [selected, setSelected] = useState<number | null>(null)
  const selectedRow = rows.find((row) => row.id === selected) ?? null
  const ask = (row: LogEntry | null) => {
    const text = logAskText(row)
    return askAgent(host, ctx.openDialog, text === null ? null : panelQuestion(ctx, text))
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget || !isAskAgentKey(event)) return
    event.preventDefault()
    ask(selectedRow)
  }
  const rowAt = (event: { target: EventTarget }): number | null => {
    const key = (event.target as HTMLElement).closest<HTMLElement>('[data-log]')?.dataset.log
    return key === undefined ? null : Number(key)
  }
  const scroller = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!scroller.current) return
    return registerDragSource(scroller.current, (event) => {
      if (!(event.target instanceof Element)) return null
      const id = rowAt({ target: event.target })
      return logAskText(rows.find((row) => row.id === id) ?? null)
    })
  }, [rows])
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
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="table"
          tabIndex={0}
          aria-label={t`日志`}
          aria-rowcount={rows.length + 1}
          className="kc-logs"
          onKeyDown={onKeyDown}
          onContextMenu={(event) => {
            const id = rowAt(event)
            if (id !== null) setSelected(id)
          }}
          onClick={(event) => {
            const id = rowAt(event)
            if (id !== null) setSelected(id)
          }}
        >
          <div className="kc-logs-head" role="row" aria-rowindex={1}>
            <span role="columnheader">{t`时间`}</span>
            <span role="columnheader">{t`来源`}</span>
            <span role="columnheader">{t`消息`}</span>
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
                    className={`kc-logs-row is-${row.level}${row.id === selectedRow?.id ? ' is-selected' : ''}`}
                    data-level={row.level}
                    data-log={row.id}
                    aria-selected={row.id === selectedRow?.id}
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
                      <span className="kc-visually-hidden">{t`${LEVEL_NAMES[row.level as LogLevel]}：`}</span>
                      {row.message}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent aria-label={t`日志菜单`}>
        <MenuEntries entries={[askAgentEntry(() => ask(selectedRow))]} />
      </ContextMenuContent>
    </ContextMenu>
  )
}
