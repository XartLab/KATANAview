// SPDX-License-Identifier: AGPL-3.0-only
import { Tabs, TabsList, TabsTrigger } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { AudioLines, Moon, Sun, Sunrise, type LucideIcon } from 'lucide-react'
import { createElement, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { applyBoardAction, boardText, pageName, parseBoard } from '../../analysis/board'
import { isBoardPanel } from '../../analysis/board'
import type { PanelContext } from '../kit/types'
import { useClockBoard } from './use-clock-board'
import { MASTHEAD_INDICES, useIndexLines } from './use-index-lines'
import { useTabMark } from '../../ui/board-motion'

// 看板自己的那几样放进面板工具条（#3124）：换页、三个指数。原来日期、换页、题材、指标各占一行，叠了四层；
// 工具条右边一直空着，放得下。换页跟别的布局改动一样经 ctx.dispatch 存进设置，页名按模板取（pageName），随界面语言变。

const ICONS: Readonly<Record<string, LucideIcon>> = { pre: Sunrise, main: AudioLines, live: Sun, after: Moon }

export const pagedBoard = (ctx: Pick<PanelContext, 'settings'>) => {
  const board = isBoardPanel(ctx.settings) ? parseBoard(ctx.settings.board) : null
  return board?.pages && board.pages.length > 1 ? board : null
}

export function PagesTool({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const board = useClockBoard(
    useMemo(() => pagedBoard(ctx), [ctx]),
    ctx.settings.tradeDate,
  )
  // 换一页要换掉整屏的格子，一次要算一百多毫秒：先把按钮亮起来画出去，下一帧再换，点下去马上有反应。
  const [going, setGoing] = useState<number | null>(null)
  const frame = useRef(0)
  // 真换页时读那一刻的版面：点完换页的两帧里还可能点了别的页签，用点击时的版面会把它盖回去。
  const latest = useRef({ board, dispatch: ctx.dispatch })
  useLayoutEffect(() => {
    latest.current = { board, dispatch: ctx.dispatch }
  })
  // 还没写进设置的那一页。两帧里就切走工作区的，卸载时补写：只取消的话，人换的页就丢了。
  const pending = useRef<number | null>(null)
  const write = useRef(() => {
    cancelAnimationFrame(frame.current)
    const { board: now, dispatch } = latest.current
    const index = pending.current
    pending.current = null
    if (!now || index === null) return
    const next = applyBoardAction(now, { type: 'page', index })
    if (next !== now) dispatch({ type: 'set', key: 'board', value: boardText(next) })
  })
  useEffect(() => write.current, [])
  const current = going ?? board?.page ?? 0
  const mark = useTabMark(current, board?.pages?.length ?? 0)
  if (!board?.pages) return null
  const go = (index: number) => {
    setGoing(index)
    pending.current = index
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      frame.current = requestAnimationFrame(() => {
        setGoing(null)
        write.current()
      })
    })
  }
  return (
    <div className="kc-board-pages-host" ref={mark}>
      <Tabs
        bare
        className="contents"
        value={String(current)}
        onValueChange={(next) => {
          const index = Number(next)
          if (!Number.isNaN(index)) go(index)
        }}
      >
        <TabsList variant="bare" className="kc-board-pages" data-mark="" aria-label={t`看板的页`}>
          {board.pages.map((page, index) => (
            <TabsTrigger bare key={page.id} value={String(index)}>
              {ICONS[page.id]
                ? createElement(ICONS[page.id], { size: 14, strokeWidth: 1.7, 'aria-hidden': true })
                : null}
              {pageName(board, index)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </div>
  )
}

/** 三个指数：当天的走势和涨跌幅；看往日时没有当天的分时，只写涨跌幅。 */
export function IndexTool({ ctx }: { ctx: PanelContext }) {
  const model = useIndexLines(String(ctx.settings.tradeDate ?? ''))
  return <IndexLines {...model} />
}

export function IndexLines({ lines, quotesStopped, minutesStopped }: ReturnType<typeof useIndexLines>) {
  const { t } = useLingui()
  const names: Record<(typeof MASTHEAD_INDICES)[number], string> = {
    '000001.XSHG': t`上证`,
    '399001.XSHE': t`深成`,
    '399006.XSHE': t`创业板`,
  }
  if (lines.every((line) => line.text === null)) return null
  return (
    <div className="kc-board-indices" data-updown={lines[0]?.updown}>
      {quotesStopped && <span className="kc-board-index">{t`报价停更`}</span>}
      {minutesStopped && <span className="kc-board-index">{t`分时停更`}</span>}
      {lines.map((line) => (
        <span
          key={line.symbol}
          className="kc-board-index"
          data-tone={line.tone}
          title={line.last === null ? undefined : line.last}
        >
          {names[line.symbol]}
          {line.path !== '' && (
            <svg className="kc-board-index-spark" viewBox="0 0 54 18" aria-hidden="true">
              <path className="kc-board-index-line is-zero" d={`M0 ${line.zero}H54`} />
              <path className="kc-board-index-line" d={line.path} />
            </svg>
          )}
          <b className="kc-board-index-val">{line.text ?? '—'}</b>
        </span>
      ))}
    </div>
  )
}
