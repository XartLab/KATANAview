// SPDX-License-Identifier: AGPL-3.0-only
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { TIMESCALE_BAND, type ChartApi } from '@katanaview/chart'
import type { PanelContext } from '../../kit/types'
import { entryDate, type NewsEntry } from './news-marks'
import { useNewsMarks } from './use-news-marks'

/**
 * 图上的新闻标记（#2189）：标记交给图表、接点击。挤不下并成一簇的，点它在点下去的地方开一个小弹层，逐项列出（日期 · 条数 · 类型 · 当日涨跌），
 * 选一项等于点那一项的标记（开事件栏）。弹层是 KatanaUI 的下拉菜单：方向键、Home / End、回车、Esc 都能用，不出所在的格子。
 */
export function NewsMarks({
  api,
  ctx,
  symbol,
  replay,
}: {
  api: ChartApi | null
  ctx: PanelContext
  symbol: string
  replay: boolean
}) {
  const { pick, closePick, choose } = useNewsMarks(api, ctx, symbol, replay)
  const { t } = useLingui()
  if (!pick || !api) return null
  const total = pick.entries.reduce((sum, entry) => sum + entry.sum.total, 0)
  return (
    <DropdownMenu
      open
      modal={false}
      onOpenChange={(next) => {
        if (!next) closePick()
      }}
    >
      {/* 看不见的锚点：点下去的那一点往上半条标记带（气泡的顶上），弹层摆在它上面，不盖住点的那个气泡。 */}
      <DropdownMenuTrigger
        className="kc-news-group-anchor"
        tabIndex={-1}
        aria-hidden
        style={{ left: pick.x, top: pick.y - TIMESCALE_BAND / 2 }}
      />
      <DropdownMenuContent
        className="kc-news-group-pop"
        side="top"
        align="center"
        aria-label={t`这一簇的新闻：${pick.entries.length} 项 · ${total} 条`}
        collisionBoundary={api.element.closest('.kc-pane') ?? undefined}
        collisionPadding={4}
        onCloseAutoFocus={(event) => {
          // 收起后焦点回到图上（锚点马上就拆掉了）。
          event.preventDefault()
          api.element.focus({ preventScroll: true })
        }}
      >
        {pick.entries.map((entry) => (
          <DropdownMenuItem key={entry.id} className="kc-news-group-item" onSelect={() => choose(entry)}>
            <GroupRow entry={entry} />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function GroupRow({ entry }: { entry: NewsEntry }) {
  const { t } = useLingui()
  const today = entry.moves.today
  return (
    <>
      <span className="kc-news-group-date">{entryDate(entry)}</span>
      <span className="kc-news-group-count">{t`${entry.sum.total} 条`}</span>
      <span className="kc-news-group-type">{entry.top ?? t`未标`}</span>
      <span className={`kc-news-group-move${today.tone ? ` is-${today.tone}` : ''}`}>
        {t`当日`} {today.text}
      </span>
    </>
  )
}
