// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Menu } from '@base-ui/react/menu'
import { ChevronDown, X } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { IconButton } from '../../ui/IconButton'
import { MenuEntries } from './MenuEntries'
import { SettingsContent } from './SettingsContent'
import {
  DOCK_WIDTH_MAX,
  DOCK_WIDTH_MIN,
  PANEL_OBJECT,
  clampDockWidth,
  fitTabs,
  locateSettings,
  settingsObjects,
  type SettingsTab,
} from './settings-model'
import type { MenuEntry, PanelContext } from './types'

// 设置栏（#352，替掉原来的模态设置窗）：停靠在面板右边，改动实时看得见。结构照 OpenMarket 设置栏（2026-10-17 读自它的截图）：
// 顶上是标题（品种与周期），下面一行是对象下拉（面板本体或图上的某个指标，带 ⌄），再下面一排页签，页签放不下的整个收进右端的 ⌄ 菜单；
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
  mode: 'docked' | 'drawer'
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
  const place = locateSettings(objects, ctx.settingsDock?.target)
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
      style={{ width: mode === 'drawer' ? `min(${width}px, 100%)` : width }}
      onKeyDown={onKeyDown}
    >
      <Grip width={width} onWidth={onWidth} />
      <header className="kc-dock-head">
        <div className="kc-dock-heading">
          <h2 className="kc-dock-title">{heading}</h2>
          {objects.length > 1 ? (
            // 对象下拉（面板本体 / 图上的每个指标）：照 OpenMarket 设置栏标题下的「主图 ⌄」，有 ⌄、悬停有底色。
            <Menu.Root modal={false}>
              <Menu.Trigger className="kc-dock-object is-menu" aria-label={t`设置对象：${object.name}`}>
                <ObjectName object={object} />
                <ChevronDown />
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner className="kc-menu-positioner" side="bottom" align="start" sideOffset={2}>
                  <Menu.Popup className="k-pop" aria-label={t`设置对象`}>
                    <MenuEntries entries={objectEntries(objects, object.id, choose)} />
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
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
      {object.tabs.length > 0 && <Tabs uid={uid} tabs={object.tabs} current={tab?.id ?? null} onSelect={go} />}
      <div
        key={`${object.id}/${tab?.id ?? ''}`}
        className="kc-dock-content"
        {...(tab ? { role: 'tabpanel', id: `${uid}-panel`, 'aria-labelledby': `${uid}-tab-${tab.id}` } : {})}
      >
        <SettingsContent ctx={ctx} object={object} tab={tab} onTarget={go} />
      </div>
    </aside>
  )
}

function ObjectName({ object }: { object: ReturnType<typeof settingsObjects>[number] }) {
  return (
    <>
      <ObjectDot object={object} />
      <span className="kc-dock-object-name">{object.name}</span>
    </>
  )
}

/** 图层的色点：取指标第一条线的颜色（照 TradingView 对象树），隐藏的变淡；主图和没有颜色的图层不放点。 */
function ObjectDot({ object }: { object: ReturnType<typeof settingsObjects>[number] }) {
  const { t } = useLingui()
  if (!object.color) return null
  const hidden = object.layer?.hidden
  return (
    <span
      className={`kc-dock-dot${hidden ? ' is-hidden' : ''}`}
      style={{ background: object.color }}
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
    icon: item.color ? <ObjectDot object={item} /> : undefined,
    onSelect: () => choose(item.id),
  }))

/** 「全部页签」按钮占的宽度（含它前面的间距）：放不下页签时留给它。要跟 panel.css 里 .kc-dock-more 的宽度和 .kc-dock-tabs 的 gap 一致。 */
const MORE_SPACE = 26 + 4

function Tabs({
  uid,
  tabs,
  current,
  onSelect,
}: {
  uid: string
  tabs: readonly SettingsTab[]
  current: string | null
  onSelect: (id: string) => void
}) {
  const { t } = useLingui()
  const box = useRef<HTMLDivElement>(null)
  const ghosts = useRef<HTMLDivElement>(null)
  // 放得下的页签（下标）：放不下的整个收进 ⌄ 菜单，不画被切掉一半的页签；当前这个永远在里面。
  const [shown, setShown] = useState<readonly number[]>(() => tabs.map((_, index) => index))
  const currentIndex = tabs.findIndex((item) => item.id === current)
  useLayoutEffect(() => {
    const element = box.current
    const row = ghosts.current
    if (!element || !row) return
    const measure = () => {
      const style = getComputedStyle(element)
      const room = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      const next = fitTabs(
        [...row.children].map((child) => child.getBoundingClientRect().width),
        room,
        parseFloat(getComputedStyle(row).columnGap) || 0,
        currentIndex,
        MORE_SPACE,
      )
      setShown((previous) =>
        previous.length === next.length && previous.every((value, index) => value === next[index]) ? previous : next,
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    observer.observe(row)
    // 字体换上之后文字宽度才是真的。
    void document.fonts?.ready.then(measure)
    return () => observer.disconnect()
  }, [tabs, currentIndex])

  // 页签的键盘：左右换页签（跟着选中，WAI-ARIA 的自动激活），Home / End 到头尾；收起来的也在循环里，选中后会换进来。
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next =
      event.key === 'ArrowRight'
        ? (currentIndex + 1) % tabs.length
        : event.key === 'ArrowLeft'
          ? (currentIndex - 1 + tabs.length) % tabs.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? tabs.length - 1
              : -1
    if (next < 0) return
    event.preventDefault()
    onSelect(tabs[next].id)
    requestAnimationFrame(() => document.getElementById(`${uid}-tab-${tabs[next].id}`)?.focus())
  }

  return (
    <div ref={box} className="kc-dock-tabs">
      <div role="tablist" aria-label={t`设置页签`} className="kc-dock-tablist" onKeyDown={onKeyDown}>
        {shown.map((index) => {
          const item = tabs[index]
          return (
            <button
              key={item.id}
              id={`${uid}-tab-${item.id}`}
              type="button"
              role="tab"
              aria-selected={item.id === current}
              aria-controls={`${uid}-panel`}
              tabIndex={item.id === current ? 0 : -1}
              className="kc-dock-tab"
              onClick={() => onSelect(item.id)}
            >
              {item.name}
            </button>
          )
        })}
      </div>
      {/* 量宽度用的影子：跟页签同样的字，不可见、不可点、不进无障碍树。 */}
      <div ref={ghosts} className="kc-dock-ghosts" aria-hidden>
        {tabs.map((item) => (
          <span key={item.id} className="kc-dock-ghost">
            {item.name}
          </span>
        ))}
      </div>
      {shown.length < tabs.length && (
        <Menu.Root modal={false}>
          <Menu.Trigger
            className="kc-dock-more"
            aria-label={t`全部页签`}
            title={t({ message: `全部页签`, context: 'tooltip' })}
          >
            <ChevronDown />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner className="kc-menu-positioner" side="bottom" align="end" sideOffset={2}>
              <Menu.Popup className="k-pop" aria-label={t`全部页签`}>
                <MenuEntries
                  entries={tabs.map((item): MenuEntry => ({
                    type: 'item',
                    label: item.name,
                    checked: item.id === current,
                    onSelect: () => onSelect(item.id),
                  }))}
                />
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      )}
    </div>
  )
}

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
