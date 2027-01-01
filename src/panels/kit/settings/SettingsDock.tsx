// SPDX-License-Identifier: AGPL-3.0-only
import { DropdownMenu, DropdownMenuTrigger } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { ChartCandlestick, ChartSpline, ChevronDown, X } from 'lucide-react'
import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { DialogMenuContent } from '../../../ui/DialogMenuContent'
import { IconButton } from '../../../ui/IconButton'
import { MenuEntries } from '../toolbar/MenuEntries'
import { SettingsContent } from './SettingsContent'
import { SettingsFooter } from './SettingsFooter'
import { SettingsRail } from './SettingsRail'
import {
  DOCK_WIDTH_MAX,
  DOCK_WIDTH_MIN,
  PANEL_OBJECT,
  clampDockWidth,
  locateSettings,
  settingsObjects,
} from './settings-model'
import type { MenuEntry, PanelContext } from '../types'

// 设置栏（#352，替掉原来的模态设置窗）：停靠在面板右边，改动实时看得见。结构照 OpenMarket 设置栏（2026-10-17 读自它的截图）：
// 顶上是标题（品种与周期），下面一行是对象下拉（面板本体或图上的某个指标，带 ⌄），下面左边一列竖排页签（#1832 起，取代原来的横排页签加 ⌄ 溢出菜单）；
// 页里是分组小标题加「名称 + 灰字说明 · 控件」的行。开关状态、看哪一页、宽度都是面板状态（走 ctx.dispatch，跟 Agent 同一条通道）。

/** 栏的外壳：mode 是并排还是浮在图上（由 DockLayout 按宽度定），宽度的拖动与键盘调整经 onWidth 交回 DockLayout。 */
export function SettingsDock({
  ctx,
  panelName,
  mode,
  width,
  onWidth,
}: {
  ctx: PanelContext
  panelName: string
  mode: 'docked' | 'drawer' | 'popover'
  width: number
  /** final 为 false 是拖动中（只改看到的宽度），true 是定下来了（存进面板）。 */
  onWidth: (width: number, final: boolean) => void
}) {
  const { t } = useLingui()
  const objects = settingsObjects(
    ctx.spec,
    ctx.instance.config,
    (layer) => ctx.spec.layerName?.(layer) ?? layer.ref,
    ctx.spec.layerColor,
  )
  // KatanaUI 退场期间仍显示关闭前的分类和撤销状态，避免闪回第一项。
  const dock = ctx.settingsDock
  const [lastDock, setLastDock] = useState(dock)
  if (dock && (dock.target !== lastDock?.target || dock.changed !== lastDock.changed)) setLastDock(dock)
  const place = locateSettings(objects, (dock ?? lastDock)?.target)
  const object = objects.find((item) => item.id === place.object) ?? objects[0]
  const tab = object.tabs.find((item) => item.id === place.tab) ?? null
  const uid = useId()
  const go = (target: string) => ctx.dispatch({ type: 'settings', target })
  const close = () => ctx.dispatch({ type: 'settings', target: null })
  const heading = ctx.spec.settingsHeading?.(ctx) ?? t`${panelName}设置`
  const choose = (id: string) => go(id === PANEL_OBJECT ? '' : id)

  // Esc 关栏。弹出的下拉与菜单挂在栏外的 DOM 里（React 事件仍冒泡上来），它们自己吃 Esc，这里只认栏里面发出的。
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
    event.stopPropagation()
    close()
  }

  return (
    <aside
      className={`kc-dock is-${mode}`}
      aria-label={t`设置`}
      data-dock-mode={mode}
      style={{ width: mode === 'popover' ? '100%' : mode === 'drawer' ? `min(${width}px, 100%)` : width }}
      onKeyDown={onKeyDown}
    >
      {mode !== 'popover' && <Grip width={width} onWidth={onWidth} />}
      <header className="kc-dock-head">
        <div className="kc-dock-heading">
          <h2 className="kc-dock-title">{heading}</h2>
          {objects.length > 1 ? (
            // 对象下拉（面板本体 / 图上的每个指标）：照 OpenMarket 设置栏标题下的「主图 ⌄」，有 ⌄、悬停有底色。
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger className="kc-dock-object is-menu" aria-label={t`设置对象：${object.name}`}>
                <ObjectName object={object} />
                <ChevronDown />
              </DropdownMenuTrigger>
              <DialogMenuContent side="bottom" align="start" sideOffset={2} aria-label={t`设置对象`}>
                <MenuEntries entries={objectEntries(objects, object.id, choose)} />
              </DialogMenuContent>
            </DropdownMenu>
          ) : (
            <span className="kc-dock-object">
              <ObjectName object={object} />
            </span>
          )}
        </div>
        <IconButton label={t`关闭设置`} onClick={close}>
          <X />
        </IconButton>
      </header>
      <div className="kc-dock-body">
        {object.tabs.length > 0 && (
          <SettingsRail uid={uid} tabs={object.tabs} current={tab?.id ?? null} onSelect={go} />
        )}
        <div
          key={`${object.id}/${tab?.id ?? ''}`}
          className="kc-dock-content"
          {...(tab ? { role: 'tabpanel', id: `${uid}-panel`, 'aria-labelledby': `${uid}-tab-${tab.id}` } : {})}
        >
          <SettingsContent ctx={ctx} object={object} tab={tab} onTarget={go} />
        </div>
      </div>
      <SettingsFooter ctx={dock ? ctx : { ...ctx, settingsDock: lastDock }} object={object} tab={tab} />
    </aside>
  )
}

function ObjectName({ object }: { object: ReturnType<typeof settingsObjects>[number] }) {
  return (
    <>
      <ObjectIcon object={object} />
      <span className="kc-dock-object-name">{object.name}</span>
    </>
  )
}

/** 对象的图标：主图是 K 线，指标是一条线，颜色取指标第一条线的颜色，隐藏的变淡。 */
function ObjectIcon({ object }: { object: ReturnType<typeof settingsObjects>[number] }) {
  const { t } = useLingui()
  if (!object.layer) return <ChartCandlestick aria-hidden="true" />
  const hidden = object.layer.hidden
  return (
    <ChartSpline
      className={`kc-dock-layer${hidden ? ' is-hidden' : ''}`}
      style={object.color ? { color: object.color } : undefined}
      role="img"
      aria-label={hidden ? t`已隐藏` : t`显示中`}
    />
  )
}

const objectEntries = (
  objects: ReturnType<typeof settingsObjects>,
  current: string,
  choose: (id: string) => void,
): MenuEntry[] =>
  objects.map((item) => ({
    type: 'item',
    label: item.name,
    checked: item.id === current,
    icon: <ObjectIcon object={item} />,
    onSelect: () => choose(item.id),
  }))

/** 栏左边缘的拖动条：左右拖调宽（向左变宽）；键盘上 ←→ 每次 16px。 */
function Grip({ width, onWidth }: { width: number; onWidth: (width: number, final: boolean) => void }) {
  const { t } = useLingui()
  const drag = useRef<{ pointer: number; x: number; width: number } | null>(null)
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current
    if (state?.pointer === event.pointerId) onWidth(clampDockWidth(state.width + state.x - event.clientX), false)
  }
  const end = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current
    if (state?.pointer !== event.pointerId) return
    drag.current = null
    event.currentTarget.releasePointerCapture(event.pointerId)
    onWidth(clampDockWidth(state.width + state.x - event.clientX), true)
  }
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t`调整设置栏宽度`}
      aria-valuenow={width}
      aria-valuemin={DOCK_WIDTH_MIN}
      aria-valuemax={DOCK_WIDTH_MAX}
      tabIndex={0}
      className="kc-dock-grip"
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { pointer: event.pointerId, x: event.clientX, width }
      }}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={(event) => {
        const step = event.key === 'ArrowLeft' ? 16 : event.key === 'ArrowRight' ? -16 : 0
        if (!step) return
        event.preventDefault()
        onWidth(clampDockWidth(width + step), true)
      }}
    />
  )
}
