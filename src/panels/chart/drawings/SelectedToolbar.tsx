// SPDX-License-Identifier: AGPL-3.0-only AND MIT
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@katana-ui/react'
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）
// src/window/drawings/SelectedToolbar.tsx 改写，取自 28b5ede（2026-10-22）。
// 照抄的：按钮的次序（颜色们、线宽、字号、线型、锁定、删除、更多）、每个按钮按 toolbar-groups 给的组读值写值（颜色不一致读作 mixed）、
// 线宽按钮上画粗细条加「Npx」、一个编辑条拖到哪里记下来（所有图共用）、更多菜单。
// 改动：1. 位置：OpenTrader 浮在被选图形的外框上方，我们的绘图层没有外框接口，默认放在绘图区上方正中（TradingView 也是），拖过以后记下位置；
// 2. 弹层、菜单、按钮用 src/ui 与 base-ui 的件，外观是我们的（panel.css 的 kc-edit-*）；
// 3. 存储：位置、自定义颜色走个人偏好；改样式走绘图层的 patchStyle，存档与对象树一致；
// 4. 模板菜单（保存、套用、恢复默认、删除）照 OpenTrader，见 TemplatesMenu；
// 5. 多选（#693）：选中几个就对几个一起改，照 TradingView；只显示选中的全都有的按钮（颜色按钮按「图标 + 标题」对上），读值不一致读作 mixed；
//    模板和设置只管单个，多选时不出现；锁定、隐藏、删除作用在整个选中；
//    不做的：告警入口、同步模式；克隆、复制、层次、表格插列行属于 T3、T6（设置的齿轮是 T5 加的）；
// 6. 更多菜单只放现有的操作：锁定、隐藏、锚定到窗格（#689，只对文字、图钉、表格出现）、删除、对象树；锁定的绘图不能删（跟 Delete 键、对象树一致），OpenTrader 允许。

import { factoryStyleFor, type Drawing, type DrawingStyle } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import {
  Anchor,
  Baseline,
  Ellipsis,
  Eye,
  EyeOff,
  GripVertical,
  ListTree,
  Lock,
  LockOpen,
  PaintBucket,
  PenLine,
  Settings,
  Trash2,
} from 'lucide-react'
import { useRef, useState, useSyncExternalStore, type PointerEvent } from 'react'
import { useRovingToolbar } from '@katana-ui/react/blocks'
import { usePanelHost } from '../../kit/host'
import { MenuEntries } from '../../kit/toolbar/MenuEntries'
import type { MenuEntry, PanelContext } from '../../kit/types'
import {
  canAnchor,
  patchDrawings,
  patchStyle,
  removeDrawings,
  selectedDrawingKey,
  setAnchored,
  subscribeDrawings,
} from './chart-drawings'
import type { DrawingTemplate } from '../../kit/drawing/drawing-tools'
import { ColorPopover } from './ColorPopover'
import { positionAndGroupEntries } from './drawing-context-menu'
import { openRangeEvents, rangeEventsAvailable } from '../timeframe/range-events'
import { Button } from '../../../ui/Button'
import { HIGHLIGHTER_WIDTHS, LINE_STYLE_DASH } from './drawing-style-options'
import { FontSizePopover } from './FontSizePopover'
import { StylePopover } from './StylePopover'
import { TemplateNameDialog } from '../appearance/TemplateNameDialog'
import { TemplatesMenu } from '../appearance/TemplatesMenu'
import {
  groupValue,
  sameColor,
  toolbarGroups,
  visibleColors,
  type ColorButton,
  type Group,
  type ToolbarGroups,
} from '../appearance/toolbar-groups'
import { useLiveDrawings } from '../use-publish-objects'
import { WidthPopover } from './WidthPopover'

const COLOR_ICONS = { 'line-tool-color': PenLine, 'background-color': PaintBucket, 'text-color': Baseline } as const

/** 选中一个绘图时浮在图上的编辑条；没有选中、正拿着工具画的时候不画。 */
export function SelectedToolbar({ ctx, armed }: { ctx: PanelContext; armed: boolean }) {
  const panel = ctx.instance.id
  const drawings = useLiveDrawings(panel)
  const selected = useSyncExternalStore(
    (listener) => subscribeDrawings(panel, listener),
    () => selectedDrawingKey(panel),
    () => '',
  )
  const ids = selected === '' ? [] : selected.split(',')
  const picked = drawings.filter((item) => ids.includes(item.id))
  if (picked.length === 0 || armed) return null
  return <Bar key={selected} ctx={ctx} drawings={picked} />
}

function Bar({ ctx, drawings }: { ctx: PanelContext; drawings: readonly Drawing[] }) {
  const drawing = drawings[0]
  const many = drawings.length > 1
  const ids = drawings.map((item) => item.id)
  const { t } = useLingui()
  const host = usePanelHost()
  const panel = ctx.instance.id
  const saved = useSelector(host.store, (state) => state.prefs.drawingTools.barPos)
  const root = useRef<HTMLDivElement>(null)
  const roving = useRovingToolbar(root)
  // 拖动中的位置（相对绘图区左上角）：松手才存进偏好。
  const [live, setLive] = useState<{ left: number; top: number } | null>(null)
  const drag = useRef<{ dx: number; dy: number; area: DOMRect; w: number; h: number; pos: typeof live } | null>(null)

  // 每个按钮对每个选中的绘图各有一组（同一种工具就是同一组）：读值把各绘图的值并在一起，写值各写各的。
  const groupsOf = new Map(drawings.map((item) => [item.id, toolbarGroups(item)]))
  const groups = groupsOf.get(drawing.id)!
  // 每个绘图都有这一项才显示：width / style / fontSize 按有没有，高亮笔的线宽档位不同，当成两种。
  const common = <T,>(pick: (g: ToolbarGroups) => (Group<T> & { highlighter?: boolean }) | undefined) => {
    const first = pick(groups)
    const per = drawings.map((item) => pick(groupsOf.get(item.id)!))
    return first && per.every((g) => g && (g.highlighter ?? false) === (first.highlighter ?? false)) ? per : null
  }
  const valuesOf = <T,>(per: readonly (Group<T> | undefined)[]) => per.flatMap((g, i) => g!.get(drawings[i]))
  // 照 OpenTrader：每次从界面改样式都把这种工具的默认记下，下一个这种绘图从它起步。
  const applyEach = <T,>(groupFor: (d: Drawing) => Group<T> | undefined, value: T) => {
    for (const item of drawings) {
      const group = groupFor(item)
      if (group)
        host.drawingToolsAction({
          type: 'saveKindDefault',
          kind: item.kind,
          style: group.set(item, item.style, value),
        })
    }
    patchStyle(panel, ids, (current) => {
      const group = groupFor(current)
      return group ? group.set(current, current.style, value) : current.style
    })
  }
  const remember = (style: DrawingStyle) =>
    host.drawingToolsAction({ type: 'saveKindDefault', kind: drawing.kind, style })
  const templates = useSelector(host.store, (state) => state.prefs.drawingTools.templates[drawing.kind]) ?? []
  const [naming, setNaming] = useState<{ style: DrawingStyle; text?: string } | null>(null)
  const applyTemplate = (template: DrawingTemplate) => {
    remember({ ...factoryStyleFor(drawing.kind), ...template.style })
    patchStyle(panel, drawing.id, (current) => ({ ...factoryStyleFor(current.kind), ...template.style }), template.text)
  }
  const applyDefault = () => {
    host.drawingToolsAction({ type: 'clearKindDefault', kind: drawing.kind })
    patchStyle(panel, drawing.id, (current) => factoryStyleFor(current.kind))
  }

  const colorTitle = (title: string): string => {
    switch (title) {
      case 'Line tool colors':
        return t`线条颜色`
      case 'Line tool backgrounds':
      case 'Background color':
        return t`背景颜色`
      case 'Line tool text colors':
      case 'Text color':
        return t`文字颜色`
      case 'Color':
        return t`颜色`
      case 'Marker color':
        return t`标记颜色`
      case 'Profit background color':
        return t`止盈背景色`
      case 'Stop background color':
        return t`止损背景色`
      case 'Background color 1':
        return t`背景颜色 1`
      case 'Background color 2':
        return t`背景颜色 2`
      default:
        return title
    }
  }

  // 颜色按钮：第一个绘图的每个按钮，在其余绘图里找「图标 + 标题 + 第几个」一样的；有一个找不到就不显示。
  const colorSets = visibleColors(drawing).flatMap((button, index, all) => {
    const nth = all.slice(0, index).filter((b) => b.id === button.id && b.title === button.title).length
    const parts = drawings.map((item) =>
      item === drawing
        ? button
        : visibleColors(item).filter((b) => b.id === button.id && b.title === button.title)[nth],
    )
    return parts.every((part) => part !== undefined) ? [{ button, parts: parts as ColorButton[] }] : []
  })

  const colorButton = ({ button, parts }: { button: ColorButton; parts: ColorButton[] }, index: number) => {
    const value = groupValue(
      parts.flatMap((part, i) => part.group.get(drawings[i])),
      sameColor,
    )
    const Icon = COLOR_ICONS[button.id]
    return (
      <ColorPopover
        key={`${button.id}:${index}`}
        value={value === 'mixed' ? '' : value}
        onChange={(color) => applyEach((d) => parts[drawings.findIndex((item) => item.id === d.id)]?.group, color)}
        label={colorTitle(button.title)}
      >
        <span className="kc-edit-face">
          <Icon />
          <span className="kc-edit-swatch" style={{ backgroundColor: value === 'mixed' ? 'transparent' : value }} />
        </span>
      </ColorPopover>
    )
  }

  const widthGroups = common((g) => g.width)
  const sizeGroups = common((g) => g.fontSize)
  const styleGroups = common((g) => g.style)
  const widthValue = widthGroups ? groupValue(valuesOf(widthGroups)) : 'mixed'
  const sizeValue = sizeGroups ? groupValue(valuesOf(sizeGroups)) : 'mixed'
  const styleValue = styleGroups ? groupValue(valuesOf(styleGroups)) : 'mixed'
  const bar = typeof widthValue === 'number' ? Math.max(1, Math.min(5, widthValue)) : 1

  // 多选：全都锁了才算锁着、全都藏了才算藏着；点一下把整个选中改成相反的。
  const locked = drawings.every((item) => item.locked === true)
  const hidden = drawings.every((item) => item.hidden === true)
  const toggleLocked = () => patchDrawings(panel, ids, { locked: !locked })
  const toggleHidden = () => patchDrawings(panel, ids, { hidden: !hidden })
  const remove = () => removeDrawings(panel, ids)
  const anchored = drawings.every((item) => item.anchored !== undefined)
  const moreEntries: MenuEntry[] = [
    { type: 'item', label: locked ? t`解锁` : t`锁定`, icon: locked ? <LockOpen /> : <Lock />, onSelect: toggleLocked },
    { type: 'item', label: hidden ? t`显示` : t`隐藏`, icon: hidden ? <Eye /> : <EyeOff />, onSelect: toggleHidden },
    ...(canAnchor(drawings)
      ? [
          {
            type: 'item',
            label: t`锚定到窗格`,
            icon: <Anchor />,
            checked: anchored,
            onSelect: () => setAnchored(panel, ids, !anchored),
          } satisfies MenuEntry,
        ]
      : []),
    { type: 'item', label: t`删除`, icon: <Trash2 />, disabled: locked, onSelect: remove },
    { type: 'separator' },
    ...positionAndGroupEntries(panel, drawings),
    { type: 'separator' },
    { type: 'item', label: t`对象树…`, icon: <ListTree />, onSelect: () => ctx.openPanelDialog('objects') },
  ]

  const onGripDown = (event: PointerEvent<HTMLSpanElement>) => {
    const el = root.current
    const parent = el?.offsetParent
    if (!el || !parent) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const box = el.getBoundingClientRect()
    const area = parent.getBoundingClientRect()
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
    if (d?.pos) host.drawingToolsAction({ type: 'setBarPos', pos: d.pos })
  }

  // 记下来的位置在绘图区缩小以后可能出了界：留一小截（够抓住拖手）在里面。
  const pos = live ?? saved
  const style = pos
    ? { left: `min(${pos.left}px, calc(100% - 96px))`, top: `min(${pos.top}px, calc(100% - 40px))` }
    : { left: '50%', top: 36, transform: 'translateX(-50%)' }

  return (
    <div
      ref={root}
      className="kc-edit-bar"
      role="toolbar"
      aria-label={t`绘图编辑条`}
      style={style}
      onKeyDown={roving.onKeyDown}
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
        <GripVertical />
      </span>
      {!many && (
        <TemplatesMenu
          templates={templates}
          onSave={() => setNaming({ style: drawing.style, text: (drawing as { text?: string }).text })}
          onApply={applyTemplate}
          onApplyDefault={applyDefault}
          onDelete={(name) => host.drawingToolsAction({ type: 'deleteTemplate', kind: drawing.kind, name })}
        />
      )}
      {colorSets.map(colorButton)}

      {widthGroups && (
        <WidthPopover
          value={typeof widthValue === 'number' ? widthValue : null}
          options={groups.width?.highlighter ? HIGHLIGHTER_WIDTHS : undefined}
          onPick={(width) => applyEach((d) => groupsOf.get(d.id)?.width, width)}
        >
          <span className="kc-edit-face wide">
            {typeof widthValue === 'number' ? (
              <>
                <svg viewBox={`0 0 18 ${bar}`} width="18" height={bar} aria-hidden="true">
                  <rect width="18" height={bar} rx={bar / 2} fill="currentColor" />
                </svg>
                <span className="kc-edit-size">{widthValue}px</span>
              </>
            ) : (
              <svg viewBox="0 0 18 12" width="18" height="12" fill="currentColor" aria-hidden="true">
                <rect y="1" width="18" height="1" rx=".5" />
                <rect y="5" width="18" height="2" rx="1" />
                <rect y="9" width="18" height="3" rx="1.5" />
              </svg>
            )}
          </span>
        </WidthPopover>
      )}

      {sizeGroups && (
        <FontSizePopover
          value={typeof sizeValue === 'number' ? sizeValue : null}
          onPick={(size) => applyEach((d) => groupsOf.get(d.id)?.fontSize, size)}
        >
          <span className="kc-edit-size">{typeof sizeValue === 'number' ? sizeValue : '—'}</span>
        </FontSizePopover>
      )}

      {styleGroups && (
        <StylePopover
          value={styleValue === 'mixed' ? null : styleValue}
          onPick={(lineStyle) => applyEach((d) => groupsOf.get(d.id)?.style, lineStyle)}
        >
          <svg width="28" height="28" fill="none" aria-hidden="true">
            {styleValue === 'mixed' ? (
              <>
                <path stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" d="M4 8h20" />
                <path stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 3" d="M4 14h20" />
                <path stroke="currentColor" strokeWidth="1.5" strokeDasharray="1.5 2.5" d="M4 20h20" />
              </>
            ) : (
              <path
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeDasharray={LINE_STYLE_DASH[styleValue]}
                d="M4 14h20"
              />
            )}
          </svg>
        </StylePopover>
      )}

      <span className="kc-edit-sep" aria-hidden="true" />
      {!many && drawing.kind === 'date-range' && rangeEventsAvailable(ctx) && (
        <Button size="sm" onClick={() => openRangeEvents(ctx, drawing)}>
          {t`区间事件`}
        </Button>
      )}
      {!many && (
        <button
          type="button"
          className="kc-rail-tool"
          aria-label={t`设置`}
          title={t`设置`}
          onClick={() => ctx.openPanelDialog('drawingSettings', { id: drawing.id })}
        >
          <Settings />
        </button>
      )}
      <button
        type="button"
        className="kc-rail-tool"
        aria-label={locked ? t`解锁` : t`锁定`}
        aria-pressed={locked}
        title={locked ? t`解锁` : t`锁定`}
        onClick={toggleLocked}
      >
        {locked ? <Lock /> : <LockOpen />}
      </button>
      <button
        type="button"
        className="kc-rail-tool"
        aria-label={hidden ? t`显示` : t`隐藏`}
        aria-pressed={hidden}
        title={hidden ? t`显示` : t`隐藏`}
        onClick={toggleHidden}
      >
        {hidden ? <EyeOff /> : <Eye />}
      </button>
      <button
        type="button"
        className="kc-rail-tool"
        aria-label={t`删除`}
        title={locked ? t`锁定的绘图不能删，先解锁` : t`删除`}
        disabled={locked}
        onClick={remove}
      >
        <Trash2 />
      </button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger className="kc-rail-tool" aria-label={t`更多`} title={t`更多`}>
          <Ellipsis />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="end" sideOffset={4} aria-label={t`更多`}>
          <MenuEntries entries={moreEntries} />
        </DropdownMenuContent>
      </DropdownMenu>
      {naming && (
        <TemplateNameDialog
          names={templates.map((template) => template.name)}
          onClose={() => setNaming(null)}
          onSave={(name) =>
            host.drawingToolsAction({
              type: 'saveTemplate',
              kind: drawing.kind,
              template: { name, style: naming.style, ...(naming.text !== undefined ? { text: naming.text } : {}) },
            })
          }
        />
      )}
    </div>
  )
}
