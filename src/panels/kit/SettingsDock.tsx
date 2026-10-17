import { Menu } from '@base-ui/react/menu'
import { ChevronDown, X } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { IconButton } from '../../ui/IconButton'
import { Led } from '../../ui/Led'
import { MenuEntries } from './MenuEntries'
import { SettingsContent } from './SettingsContent'
import {
  DOCK_WIDTH_MAX,
  DOCK_WIDTH_MIN,
  PANEL_OBJECT,
  clampDockWidth,
  locateSettings,
  settingsObjects,
  type SettingsTab,
} from './settings-model'
import type { MenuEntry, PanelContext } from './types'

// 设置栏（#352，替掉原来的模态设置窗）：停靠在面板右边，改动实时看得见。结构照 OpenMarket 设置栏（2026-10-17 读自它的截图）：
// 顶上是标题带下拉（对象：面板本体或图上的某个指标），下面一排页签，页签放不下时横向滚动、右端出现 ⌄ 列出全部；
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
  const objects = settingsObjects(ctx.spec, ctx.instance.config, (layer) => ctx.spec.layerName?.(layer) ?? layer.ref)
  const place = locateSettings(objects, ctx.settingsDock?.target)
  const object = objects.find((item) => item.id === place.object) ?? objects[0]
  const tab = object.tabs.find((item) => item.id === place.tab) ?? null
  const uid = useId()
  const go = (target: string) => ctx.dispatch({ type: 'settings', target })
  const close = () => ctx.dispatch({ type: 'settings', target: null })
  const heading = ctx.spec.settingsHeading?.(ctx) ?? `${panelName}设置`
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
      aria-label="设置"
      data-dock-mode={mode}
      style={{ width: mode === 'drawer' ? `min(${width}px, 100%)` : width }}
      onKeyDown={onKeyDown}
    >
      <Grip width={width} onWidth={onWidth} />
      <header className="kc-dock-head">
        <div className="kc-dock-heading">
          {objects.length > 1 ? (
            <Menu.Root modal={false}>
              <Menu.Trigger className="kc-dock-title is-menu" aria-label={`${heading}，选择设置对象`}>
                <span>{heading}</span>
                <ChevronDown />
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner className="kc-menu-positioner" side="bottom" align="start" sideOffset={2}>
                  <Menu.Popup className="k-pop" aria-label="设置对象">
                    <MenuEntries entries={objectEntries(objects, object.id, choose)} />
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
          ) : (
            <h2 className="kc-dock-title">{heading}</h2>
          )}
          <span className="kc-dock-object">
            {object.kind === 'layer' && (
              <Led state={object.layer?.hidden ? 'off' : 'on'} label={object.layer?.hidden ? '已隐藏' : '显示中'} />
            )}
            {object.name}
          </span>
        </div>
        <IconButton label="关闭设置" onClick={close}>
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

const objectEntries = (
  objects: ReturnType<typeof settingsObjects>,
  current: string,
  choose: (id: string) => void,
): MenuEntry[] =>
  objects.map((item) => ({
    type: 'item',
    label: item.name,
    checked: item.id === current,
    icon:
      item.kind === 'layer' ? (
        <Led state={item.layer?.hidden ? 'off' : 'on'} label={item.layer?.hidden ? '已隐藏' : '显示中'} />
      ) : undefined,
    onSelect: () => choose(item.id),
  }))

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
  const list = useRef<HTMLDivElement>(null)
  // 放不下时：overflow 决定要不要 ⌄，fade 是两端哪边还有没露出来的页签（边上淡出，提示能滚）。
  const [fit, setFit] = useState({ overflow: false, before: false, after: false })
  const { overflow } = fit
  useLayoutEffect(() => {
    const element = list.current
    if (!element) return
    const measure = () => {
      const next = {
        overflow: element.scrollWidth > element.clientWidth + 1,
        before: element.scrollLeft > 1,
        after: element.scrollLeft + element.clientWidth < element.scrollWidth - 1,
      }
      setFit((current) =>
        current.overflow === next.overflow && current.before === next.before && current.after === next.after
          ? current
          : next,
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    element.addEventListener('scroll', measure, { passive: true })
    return () => {
      observer.disconnect()
      element.removeEventListener('scroll', measure)
    }
  }, [tabs])
  // 当前页签滚进可见范围（从 ⌄ 里选了排在后面的页签、或外面指定了落点时）。
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [current])

  // 页签的键盘：左右换页签（跟着选中，WAI-ARIA 的自动激活），Home / End 到头尾。
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = tabs.findIndex((item) => item.id === current)
    const next =
      event.key === 'ArrowRight'
        ? (index + 1) % tabs.length
        : event.key === 'ArrowLeft'
          ? (index - 1 + tabs.length) % tabs.length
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
    <div className="kc-dock-tabs">
      <div
        ref={list}
        role="tablist"
        aria-label="设置页签"
        className="kc-dock-tablist"
        data-fade={`${fit.before ? 'start' : ''}${fit.after ? ' end' : ''}`.trim() || undefined}
        onKeyDown={onKeyDown}
      >
        {tabs.map((item) => (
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
        ))}
      </div>
      {overflow && (
        <Menu.Root modal={false}>
          <Menu.Trigger className="kc-dock-more" aria-label="全部页签" title="全部页签">
            <ChevronDown />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner className="kc-menu-positioner" side="bottom" align="end" sideOffset={2}>
              <Menu.Popup className="k-pop" aria-label="全部页签">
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
      aria-label="调整设置栏宽度"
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
