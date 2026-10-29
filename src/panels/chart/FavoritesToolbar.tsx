// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）
// src/window/drawings/FavoritesToolbar.tsx 与 favorite-tools.ts 改写，取自 28b5ede（2026-10-22）。
// 照抄的：浮在图上的一条收藏工具，左边一个拖手，一个工具一个按钮，点了拿起这个工具；拖到哪里记下来，下次还在那里；
// 右键菜单可以隐藏它；没有收藏的工具时不画。拖的时候夹在图的范围里。
// 改动：1. Solid 的信号换成 React；位置存个人偏好（OpenTrader 存在它自己的 kv），收藏的工具与显示开关沿用图表设置里原有的
// drawingFavorites、showFavoritesStrip；2. 加了竖放（#912，OpenTrader 没有），右键菜单里切；
// 3. 外观用 src/ui 与 token（panel.css 的 kc-favorites-strip），不搬 OpenTrader 的 CSS；工具图标沿用绘图栏的。

import { ContextMenu } from '@base-ui/react/context-menu'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { GripHorizontal, GripVertical } from 'lucide-react'
import { useRef, useState, type PointerEvent } from 'react'
import { useRovingToolbar } from '../../ui/use-roving-toolbar'
import { usePanelHost } from '../kit/host'
import { MenuEntries } from '../kit/MenuEntries'
import type { PanelContext } from '../kit/types'
import { visibleTools } from './drawings'
import { set } from './shared'
import { ToolIcon } from './ToolIcon'

type Pos = { left: number; top: number }
type Armed = { tool: string } | null

/** 收藏条只放绘图栏上列着的工具：正式构建里还画不了的不出（#722；收藏设置本身不删）。 */
const STRIP_TOOLS = visibleTools(import.meta.env.PROD).flatMap((group) => group.tools)

export function FavoritesToolbar({
  ctx,
  armed,
  onArm,
}: {
  ctx: PanelContext
  armed: Armed
  onArm: (armed: { tool: string; sticky: boolean } | null) => void
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const saved = useSelector(host.store, (state) => state.prefs.drawingTools.favoritesPos)
  const vertical = useSelector(host.store, (state) => state.prefs.drawingTools.favoritesVertical)
  const root = useRef<HTMLDivElement>(null)
  const roving = useRovingToolbar(root)
  // 拖动中的位置（相对绘图区左上角）：松手才存进偏好。
  const [live, setLive] = useState<Pos | null>(null)
  const drag = useRef<{ dx: number; dy: number; area: DOMRect; w: number; h: number; pos: Pos } | null>(null)

  const tools = (ctx.settings.drawingFavorites as string[]).flatMap((id) =>
    STRIP_TOOLS.filter((tool) => tool.id === id),
  )
  if (ctx.settings.showFavoritesStrip !== true || tools.length === 0) return null

  const onGripDown = (event: PointerEvent<HTMLSpanElement>) => {
    const el = root.current
    const parent = el?.offsetParent
    if (!el || !parent) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const box = el.getBoundingClientRect()
    const area = parent.getBoundingClientRect()
    // 第一次拖时条还在 CSS 的默认位置：把它此刻的位置换成相对绘图区的，不然一动就跳。
    const pos = { left: box.left - area.left, top: box.top - area.top }
    drag.current = { dx: event.clientX - box.left, dy: event.clientY - box.top, area, w: box.width, h: box.height, pos }
    setLive(pos)
  }
  const onGripMove = (event: PointerEvent<HTMLSpanElement>) => {
    const d = drag.current
    if (!d) return
    const pos = {
      left: Math.max(0, Math.min(d.area.width - d.w, event.clientX - d.area.left - d.dx)),
      top: Math.max(0, Math.min(d.area.height - d.h, event.clientY - d.area.top - d.dy)),
    }
    d.pos = pos
    setLive(pos)
  }
  const onGripUp = () => {
    const d = drag.current
    drag.current = null
    setLive(null)
    if (d) host.drawingToolsAction({ type: 'setFavoritesPos', pos: d.pos })
  }

  // 记下来的位置在绘图区缩小以后可能出了界：留一小截（够抓住拖手）在里面。
  const pos = live ?? saved
  const style = pos
    ? { left: `min(${pos.left}px, calc(100% - 48px))`, top: `min(${pos.top}px, calc(100% - 48px))` }
    : undefined
  const Grip = vertical ? GripHorizontal : GripVertical

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        render={
          <div
            ref={root}
            className={`kc-favorites-strip${vertical ? ' is-vertical' : ''}`}
            role="toolbar"
            aria-label={t`收藏的绘图工具`}
            aria-orientation={vertical ? 'vertical' : 'horizontal'}
            style={style}
            onKeyDown={roving.onKeyDown}
            // 图表自己的右键菜单挂在外面这层：收藏条上右键只弹收藏条的菜单。
            onContextMenu={(event) => event.stopPropagation()}
          />
        }
      >
        <span
          className="kc-edit-grip"
          title={t`拖动`}
          aria-hidden="true"
          onPointerDown={onGripDown}
          onPointerMove={onGripMove}
          onPointerUp={onGripUp}
          onPointerCancel={onGripUp}
        >
          <Grip />
        </span>
        {tools.map((tool) => (
          <button
            type="button"
            key={tool.id}
            className={`kc-rail-tool${armed?.tool === tool.id ? ' is-on' : ''}`}
            aria-label={tool.name}
            title={tool.name}
            onClick={() => onArm(armed?.tool === tool.id ? null : { tool: tool.id, sticky: false })}
          >
            <ToolIcon id={tool.id} />
          </button>
        ))}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="kc-menu-positioner">
          <ContextMenu.Popup className="k-pop" aria-label={t`收藏条菜单`}>
            <MenuEntries
              entries={[
                {
                  type: 'item',
                  label: vertical ? t`横着放` : t`竖着放`,
                  onSelect: () => host.drawingToolsAction({ type: 'setFavoritesVertical', vertical: !vertical }),
                },
                { type: 'item', label: t`隐藏收藏条`, onSelect: () => set(ctx, 'showFavoritesStrip', false) },
              ]}
            />
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
