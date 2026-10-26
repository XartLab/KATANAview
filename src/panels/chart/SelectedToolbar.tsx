// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）
// src/window/drawings/SelectedToolbar.tsx 改写，取自 28b5ede（2026-10-22）。
// 照抄的：按钮的次序（颜色们、线宽、字号、线型、锁定、删除、更多）、每个按钮按 toolbar-groups 给的组读值写值（颜色不一致读作 mixed）、
// 线宽按钮上画粗细条加「Npx」、一个编辑条拖到哪里记下来（所有图共用）、更多菜单。
// 改动：1. 位置：OpenTrader 浮在被选图形的外框上方，我们的绘图层没有外框接口，默认放在绘图区上方正中（TradingView 也是），拖过以后记下位置；
// 2. 弹层、菜单、按钮用 src/ui 与 base-ui 的件，外观是我们的（panel.css 的 kc-edit-*）；
// 3. 存储：位置、自定义颜色走个人偏好；改样式走绘图层的 patchStyle，存档与对象树一致；
// 4. 模板菜单（保存、套用、恢复默认、删除）照 OpenTrader，见 TemplatesMenu；
// 5. 不做的：告警入口、同步模式；克隆、复制、层次、锚定、表格插列行属于 T3、T6（设置的齿轮是 T5 加的）；
// 6. 更多菜单只放现有的操作：锁定、隐藏、删除、对象树；锁定的绘图不能删（跟 Delete 键、对象树一致），OpenTrader 允许；
// 7. 多选（#693，照 TradingView 批量改色）：编辑条照样出现，颜色、线宽、线型、字号只放选中的每一个都有的（见 batch-groups），
//    改一次作用在全部；锁定、隐藏看是不是全都锁着 / 藏着再整组翻（全锁着才显示「解锁」），删除删掉没锁定的；
//    模板（按工具种类存）和设置窗（一个绘图一个）只在选中一个时有。

import { Menu } from '@base-ui/react/menu'
import { factoryStyleFor, type Drawing, type DrawingStyle } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import {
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
import { useRovingToolbar } from '../../ui/use-roving-toolbar'
import { usePanelHost } from '../kit/host'
import { MenuEntries } from '../kit/MenuEntries'
import type { MenuEntry, PanelContext } from '../kit/types'
import { batchGroups } from './batch-groups'
import { patchDrawings, patchStyle, removeDrawings, selectedDrawingIds, subscribeDrawings } from './chart-drawings'
import type { DrawingTemplate } from '../kit/drawing-tools'
import { ColorPopover } from './ColorPopover'
import { HIGHLIGHTER_WIDTHS, LINE_STYLE_DASH } from './drawing-style-options'
import { FontSizePopover } from './FontSizePopover'
import { StylePopover } from './StylePopover'
import { TemplateNameDialog } from './TemplateNameDialog'
import { TemplatesMenu } from './TemplatesMenu'
import { groupValue, sameColor, type ColorButton, type Group } from './toolbar-groups'
import { useLiveDrawings } from './use-publish-objects'
import { WidthPopover } from './WidthPopover'

const COLOR_ICONS = { 'line-tool-color': PenLine, 'background-color': PaintBucket, 'text-color': Baseline } as const

/** 选中绘图时浮在图上的编辑条（选中几个就作用在几个上）；没有选中、正拿着工具画的时候不画。 */
export function SelectedToolbar({ ctx, armed }: { ctx: PanelContext; armed: boolean }) {
  const panel = ctx.instance.id
  const drawings = useLiveDrawings(panel)
  const ids = useSyncExternalStore(
    (listener) => subscribeDrawings(panel, listener),
    () => selectedDrawingIds(panel),
    () => NO_IDS,
  )
  const picked = ids.flatMap((id) => drawings.filter((item) => item.id === id))
  if (picked.length === 0 || armed) return null
  // 换了选中的那一组就换一个编辑条（弹层、命名框不留到别的绘图上）。
  return <Bar key={picked.map((d) => d.id).join(' ')} ctx={ctx} drawings={picked} />
}

const NO_IDS: readonly string[] = []

function Bar({ ctx, drawings }: { ctx: PanelContext; drawings: readonly Drawing[] }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const panel = ctx.instance.id
  const saved = useSelector(host.store, (state) => state.prefs.drawingTools.barPos)
  const root = useRef<HTMLDivElement>(null)
  const roving = useRovingToolbar(root)
  // 拖动中的位置（相对绘图区左上角）：松手才存进偏好。
  const [live, setLive] = useState<{ left: number; top: number } | null>(null)
  const drag = useRef<{ dx: number; dy: number; area: DOMRect; w: number; h: number; pos: typeof live } | null>(null)

  const drawing = drawings[0]
  const single = drawings.length === 1
  const ids = drawings.map((d) => d.id)
  const groups = batchGroups(drawings)
  /** 一个按钮的值：选中的全部绘图在这组里的值（不一致是 mixed）。 */
  const valueOf = <T,>(group: Group<T>, same?: (a: T, b: T) => boolean) =>
    groupValue(
      drawings.flatMap((d) => group.get(d)),
      same,
    )
  // 照 OpenTrader：每次从界面改样式都把这种工具的默认记下，下一个这种绘图从它起步（多选时每种工具记一次）。
  const remember = (kind: Drawing['kind'], style: DrawingStyle) =>
    host.drawingToolsAction({ type: 'saveKindDefault', kind, style })
  const apply = <T,>(group: Group<T>, value: T) => {
    const kinds = new Set<string>()
    for (const d of drawings) {
      if (kinds.has(d.kind)) continue
      kinds.add(d.kind)
      remember(d.kind, group.set(d, d.style, value))
    }
    patchStyle(panel, ids, (current) => group.set(current, current.style, value))
  }
  const templates = useSelector(host.store, (state) => state.prefs.drawingTools.templates[drawing.kind]) ?? []
  const [naming, setNaming] = useState<{ style: DrawingStyle; text?: string } | null>(null)
  const applyTemplate = (template: DrawingTemplate) => {
    remember(drawing.kind, { ...factoryStyleFor(drawing.kind), ...template.style })
    patchStyle(
      panel,
      [drawing.id],
      (current) => ({ ...factoryStyleFor(current.kind), ...template.style }),
      template.text,
    )
  }
  const applyDefault = () => {
    host.drawingToolsAction({ type: 'clearKindDefault', kind: drawing.kind })
    patchStyle(panel, [drawing.id], (current) => factoryStyleFor(current.kind))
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

  const colorButton = (button: ColorButton, index: number) => {
    const value = valueOf(button.group, sameColor)
    const Icon = COLOR_ICONS[button.id]
    return (
      <ColorPopover
        key={`${button.id}:${index}`}
        value={value === 'mixed' ? '' : value}
        onChange={(color) => apply(button.group, color)}
        label={colorTitle(button.title)}
      >
        <span className="kc-edit-face">
          <Icon />
          <span className="kc-edit-swatch" style={{ backgroundColor: value === 'mixed' ? 'transparent' : value }} />
        </span>
      </ColorPopover>
    )
  }

  const widthValue = groups.width ? valueOf(groups.width) : 'mixed'
  const sizeValue = groups.fontSize ? valueOf(groups.fontSize) : 'mixed'
  const styleValue = groups.style ? valueOf(groups.style) : 'mixed'
  const bar = typeof widthValue === 'number' ? Math.max(1, Math.min(5, widthValue)) : 1

  // 多选时全都锁着才算锁着（按钮翻成解锁），否则一按全锁上；隐藏同理。删除删掉没锁定的，全锁着才灰掉。
  const locked = drawings.every((d) => d.locked === true)
  const hidden = drawings.every((d) => d.hidden === true)
  const toggleLocked = () => patchDrawings(panel, ids, { locked: !locked })
  const toggleHidden = () => patchDrawings(panel, ids, { hidden: !hidden })
  const remove = () => removeDrawings(panel, ids)
  const moreEntries: MenuEntry[] = [
    { type: 'item', label: locked ? t`解锁` : t`锁定`, icon: locked ? <LockOpen /> : <Lock />, onSelect: toggleLocked },
    { type: 'item', label: hidden ? t`显示` : t`隐藏`, icon: hidden ? <Eye /> : <EyeOff />, onSelect: toggleHidden },
    { type: 'item', label: t`删除`, icon: <Trash2 />, disabled: locked, onSelect: remove },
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
      {single && (
        <TemplatesMenu
          templates={templates}
          onSave={() => setNaming({ style: drawing.style, text: (drawing as { text?: string }).text })}
          onApply={applyTemplate}
          onApplyDefault={applyDefault}
          onDelete={(name) => host.drawingToolsAction({ type: 'deleteTemplate', kind: drawing.kind, name })}
        />
      )}
      {groups.colors.map(colorButton)}

      {groups.width && (
        <WidthPopover
          value={typeof widthValue === 'number' ? widthValue : null}
          options={groups.width.highlighter ? HIGHLIGHTER_WIDTHS : undefined}
          onPick={(width) => apply(groups.width!, width)}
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

      {groups.fontSize && (
        <FontSizePopover
          value={typeof sizeValue === 'number' ? sizeValue : null}
          onPick={(size) => apply(groups.fontSize!, size)}
        >
          <span className="kc-edit-size">{typeof sizeValue === 'number' ? sizeValue : '—'}</span>
        </FontSizePopover>
      )}

      {groups.style && (
        <StylePopover
          value={styleValue === 'mixed' ? null : styleValue}
          onPick={(lineStyle) => apply(groups.style!, lineStyle)}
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
      {single && (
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
      <Menu.Root modal={false}>
        <Menu.Trigger className="kc-rail-tool" aria-label={t`更多`} title={t`更多`}>
          <Ellipsis />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner className="kc-menu-positioner" side="bottom" align="end" sideOffset={4}>
            <Menu.Popup className="k-pop" aria-label={t`更多`}>
              <MenuEntries entries={moreEntries} />
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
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
