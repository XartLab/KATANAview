// SPDX-License-Identifier: AGPL-3.0-only
import { Menu } from '@base-ui/react/menu'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { ChevronDown, Search, X } from 'lucide-react'
import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import '../../styles/settings-window.css'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { usePanelHost } from './host'
import { MenuEntries } from './MenuEntries'
import { changedPrefs, readPrefs, restorePrefs, type PrefSnapshot } from './pref-fields'
import { SettingsContent } from './SettingsContent'
import { clampOffset, type Box, type Offset } from './settings-drag'
import { SettingsHoverContext, type HoverInfo } from './settings-hover'
import {
  PANEL_OBJECT,
  fieldRows,
  locateSettings,
  restoreActions,
  rowMatches,
  settingsObjects,
  settingsSegments,
  visibleFields,
} from './settings-model'
import { restoreOpener } from './settings-opener'
import { SettingsNav } from './SettingsNav'
import { templateEntries } from './TemplatesDialog'
import type { PanelContext } from './types'

// 设置窗（#1745，取代 #352 的右侧设置栏）：居中的窗，操作逻辑照 TradingView 设置窗——左边竖排分类、右边内容、左下模板、右下取消 / 确定；
// 取消、×、Esc 把面板改回打开时的样子，确定保留；改动照旧实时作用在图上（都走 ctx.dispatch，和 Agent 同一条通道）。
// 样子是我们自己的（原型分支 proto/settings-dialog 的方案 A）：标题带点阵小字，顶上有搜索设置项，底部一行说明区显示悬停或聚焦那一项的说明。
// 窗不是模态：可以拖标题栏挪开看后面的图，点窗外不关（免得误丢改动）；一次只开一个面板的设置（store 的 settings 动作保证）。
// 窗约 920×700、两角 12px 斜切、升起 180ms：都是原型里凭眼睛定的，待用户看过（见 settings-window.css）。

/** 升起与落下的时长（毫秒），要跟 settings-window.css 里 --kc-setwin-ms 一致。原型定的，待用户看过。 */
const EXIT_MS = 180

export function SettingsWindow({
  ctx,
  panelName,
  returnFocus,
}: {
  ctx: PanelContext
  panelName: string
  /** 关了以后没有入口可还焦点时落到哪（面板主体）。 */
  returnFocus: () => HTMLElement | null
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const uid = useId()
  const objects = settingsObjects(
    ctx.spec,
    ctx.instance.config,
    (layer) => ctx.spec.layerName?.(layer) ?? layer.ref,
    ctx.spec.layerColor,
  )
  const target = ctx.settingsWindow?.target
  const place = locateSettings(objects, target)
  const object = objects.find((item) => item.id === place.object) ?? objects[0]
  const panel = objects.find((item) => item.id === PANEL_OBJECT) ?? objects[0]
  const tab = object.kind === 'panel' ? (object.tabs.find((item) => item.id === place.tab) ?? null) : null
  const layers = objects.filter((item) => item.kind === 'layer')
  const segments = settingsSegments(ctx.spec, panel.tabs)
  const listedTabs = segments.flatMap((segment) => segment.tabs)

  // 打开时的样子：取消改回它。面板配置在打开的那一刻定下，全局设置（一键交易、告警偏好）同理。
  const [opened] = useState(() => ({
    config: ctx.instance.config,
    prefs: readPrefs(ctx.spec.fields, host.store.get().prefs),
  }))
  const nowPrefs = useSelector(host.store, (state) => readPrefs(ctx.spec.fields, state.prefs), { compare: shallowSame })
  const changed =
    restoreActions(ctx.spec, opened.config, ctx.instance.config).length + changedPrefs(opened.prefs, nowPrefs)

  const [query, setQuery] = useState('')
  const searching = query.trim() !== ''
  const [hover, setHover] = useState<HoverInfo | null>(null)
  const [offset, setOffset] = useState<Offset>({ x: 0, y: 0 })
  const [leaving, setLeaving] = useState(false)
  const win = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)

  const go = (id: string) => {
    setQuery('')
    ctx.dispatch({ type: 'settings', target: id === PANEL_OBJECT ? '' : id })
  }

  // 落下：动完再真的关（store 里的 settings 置空，窗随之卸载）。外面直接关掉（再点齿轮、面板被删）时窗马上卸载，不走这里。
  const finish = useEffectEvent(() => ctx.dispatch({ type: 'settings', target: null }))
  useEffect(() => {
    if (!leaving) return
    const timer = window.setTimeout(finish, EXIT_MS)
    return () => window.clearTimeout(timer)
  }, [leaving])
  const confirm = () => setLeaving(true)
  const cancel = () => {
    for (const action of restoreActions(ctx.spec, opened.config, ctx.instance.config)) ctx.dispatch(action)
    restorePrefs(host, opened.prefs, nowPrefs)
    setLeaving(true)
  }

  // 开：焦点到内容里第一个控件，没有就落在当前分类上；关：焦点回到打开它的入口（入口没了落在面板主体上）。
  useEffect(() => {
    const root = win.current
    const first =
      root?.querySelector<HTMLElement>(
        '.kc-setwin-content :is(input, button, select, textarea, [role="switch"], [role="checkbox"], [role="combobox"]):not(:disabled)',
      ) ?? root?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    first?.focus({ preventScroll: true })
    return () => restoreOpener(returnFocus())
    // 只在窗打开时跑一次：之后换页不该把焦点抢回来。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 目标是一组（时间轴菜单的「更多设置…」）时滚到那一组，不然从页顶开始。
  useEffect(() => {
    const group = target ? content.current?.querySelector(`[data-section="${CSS.escape(target)}"]`) : null
    if (group) group.scrollIntoView({ block: 'start' })
  }, [target])

  // Esc 取消。弹出的下拉与菜单挂在窗外的 DOM 里（React 事件仍冒泡上来），它们自己吃 Esc，这里只认窗里面发出的。
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
    event.stopPropagation()
    cancel()
  }

  // 拖标题栏挪窗：按下时记下窗当时的位置，之后每次移动按位移算偏移并夹在屏内。
  const drag = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button, input, a')) return
    const rect = win.current?.getBoundingClientRect()
    if (!rect) return
    const start: Box = { left: rect.left, top: rect.top, width: rect.width }
    const base = offset
    const from = { x: event.clientX, y: event.clientY }
    const move = (next: globalThis.PointerEvent) =>
      setOffset(
        clampOffset({ x: base.x + next.clientX - from.x, y: base.y + next.clientY - from.y }, base, start, {
          width: window.innerWidth,
          height: window.innerHeight,
        }),
      )
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  const heading = ctx.spec.settingsHeading?.(ctx) ?? t`${panelName}设置`
  const index = tab ? listedTabs.findIndex((item) => item.id === tab.id) : -1
  const found = listedTabs.some((item) =>
    item.groups.some((group) =>
      fieldRows(visibleFields(group.fields, ctx.settings)).some((row) => rowMatches(row, query)),
    ),
  )

  return createPortal(
    <div className="kc-setroot">
      <div className="kc-setdrag" style={{ transform: `translate(${offset.x}px, ${offset.y}px)` }}>
        <div
          ref={win}
          className={`kc-setwin${leaving ? ' is-leaving' : ''}`}
          role="dialog"
          aria-modal="false"
          aria-label={heading}
          onKeyDown={onKeyDown}
        >
          <header className="kc-setwin-head" onPointerDown={drag}>
            <div className="kc-setwin-title">
              <small>SETTINGS</small>
              <h2>{heading}</h2>
            </div>
            <label className="kc-setwin-search">
              <Search aria-hidden />
              <input
                type="text"
                value={query}
                placeholder={t`搜索设置项`}
                aria-label={t`搜索设置项`}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <IconButton label={t`关闭设置`} onClick={cancel}>
              <X />
            </IconButton>
          </header>
          <div className="kc-setwin-body">
            <SettingsNav
              segments={segments}
              layers={layers}
              currentTab={tab?.id ?? null}
              currentLayer={object.kind === 'layer' ? object.id : null}
              settings={ctx.settings}
              searching={searching}
              onSelect={go}
            />
            <SettingsHoverContext.Provider value={setHover}>
              <div
                ref={content}
                key={searching ? 'search' : `${object.id}/${tab?.id ?? ''}`}
                className="kc-setwin-content"
                role="tabpanel"
                id={`${uid}-panel`}
              >
                {searching ? (
                  <>
                    {listedTabs.map((item) => (
                      <section key={item.id} className="kc-setwin-found">
                        <h3 className="kc-setwin-page">{item.name}</h3>
                        <SettingsContent ctx={ctx} object={panel} tab={item} onTarget={go} query={query} />
                      </section>
                    ))}
                    {!found && <p className="kc-setwin-none">{t`没有名称里带「${query.trim()}」的设置项`}</p>}
                  </>
                ) : (
                  <>
                    {object.kind === 'layer' ? (
                      <h3 className="kc-setwin-page">{object.name}</h3>
                    ) : (
                      tab && (
                        <h3 className="kc-setwin-page">
                          {index >= 0 && (
                            <span className="kc-setwin-page-no">{String(index + 1).padStart(2, '0')}</span>
                          )}
                          {tab.name}
                        </h3>
                      )
                    )}
                    <SettingsContent ctx={ctx} object={object} tab={tab} onTarget={go} />
                  </>
                )}
              </div>
            </SettingsHoverContext.Provider>
          </div>
          <footer className="kc-setwin-foot">
            <Menu.Root modal={false}>
              <Menu.Trigger className="k-btn kc-setwin-template" aria-label={t`模板`}>
                {t`模板`}
                <ChevronDown aria-hidden />
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner className="kc-menu-positioner" side="top" align="start" sideOffset={4}>
                  <Menu.Popup className="k-pop" aria-label={t`模板`}>
                    <MenuEntries entries={templateEntries(ctx)} />
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
            <div className="kc-setwin-hint" aria-live="polite">
              {hover ? (
                <>
                  <b>{hover.name}</b>
                  {hover.tip ?? t`这一项没有写说明`}
                </>
              ) : (
                t`把指针移到一项上，这里写它是什么、改了会怎样。`
              )}
            </div>
            <span className={`kc-setwin-dirty${changed > 0 ? ' is-on' : ''}`} aria-live="polite">
              {changed > 0 ? t`已改 ${changed} 项` : t`未改动`}
            </span>
            <Button onClick={cancel}>{t`取消`}</Button>
            <Button variant="primary" onClick={confirm}>
              {t`确定`}
            </Button>
          </footer>
        </div>
      </div>
    </div>,
    document.body,
  )
}

const shallowSame = (a: PrefSnapshot, b: PrefSnapshot) => changedPrefs(a, b) === 0 && changedPrefs(b, a) === 0
