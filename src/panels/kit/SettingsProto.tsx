// SPDX-License-Identifier: AGPL-3.0-only
// PROTOTYPE — 用完就扔，不进 main。问题：面板设置换成居中大窗后该长什么样（用户 2026-11-11：设置菜单内容不理想、页签对不上操作逻辑、
// 视觉要到游戏选项菜单的水准）。三个方案挂在真实工作区上，用 ?settings=A|B|C 切换（底部浮条或 [ / ] 键）；不带参数就是原来的设置栏。
// 操作逻辑三个方案一样，照 TradingView 图表设置窗（左边竖排分类全部可见、右边内容、取消还原、确定保留；分类出处见
// docs/parity/tradingview.md 第 4 节）。字段行直接复用 SettingsContent，所以这里只回答外壳与层级，不回答每一页该放哪些项。
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import '../../styles/settings-proto.css'
import { SettingsContent } from './SettingsContent'
import { PANEL_OBJECT, locateSettings, settingsObjects, type SettingsObject, type SettingsTab } from './settings-model'
import type { PanelContext } from './types'

const VARIANTS = [
  ['A', '控制台对话框'],
  ['B', '全屏选项菜单'],
  ['C', '检查器长页'],
] as const
type Variant = (typeof VARIANTS)[number][0]

const read = (): Variant | null => {
  const value = new URLSearchParams(window.location.search).get('settings')
  return VARIANTS.some(([id]) => id === value) ? (value as Variant) : null
}
const listen = (notify: () => void) => {
  window.addEventListener('settings-proto', notify)
  return () => window.removeEventListener('settings-proto', notify)
}
const write = (variant: Variant) => {
  const url = new URL(window.location.href)
  url.searchParams.set('settings', variant)
  window.history.replaceState(window.history.state, '', url)
  window.dispatchEvent(new Event('settings-proto'))
}
export const useSettingsProto = () => useSyncExternalStore(listen, read)

// 分类分段：图表那几页照 TradingView 的次序（Symbol、Status line、Scales and lines、Canvas），订单流是 ATAS 那一类，交易、绘图各一段。
const SEGMENTS: [string, string[]][] = [
  ['图表', ['style', 'statusLine', 'priceAxis', 'timeAxis', 'canvas', 'pane', 'source']],
  ['订单流', ['footprint', 'tpo', 'orderFlow']],
  ['交易', ['trading']],
  ['绘图', ['drawing']],
]
function segments(tabs: readonly SettingsTab[]): [string, SettingsTab[]][] {
  const used = new Set<string>()
  const out: [string, SettingsTab[]][] = []
  for (const [name, ids] of SEGMENTS) {
    const hit = ids.flatMap((id) => tabs.filter((tab) => tab.id === id))
    for (const tab of hit) used.add(tab.id)
    if (hit.length) out.push([name, hit])
  }
  const rest = tabs.filter((tab) => !used.has(tab.id))
  if (rest.length) out.push([out.length ? '其他' : '设置', rest])
  return out
}

type Hover = { name: string; note: string } | null

export function SettingsProto({
  ctx,
  panelName,
  variant,
}: {
  ctx: PanelContext
  panelName: string
  variant: Variant
}) {
  const objects = settingsObjects(
    ctx.spec,
    ctx.instance.config,
    (layer) => ctx.spec.layerName?.(layer) ?? layer.ref,
    ctx.spec.layerColor,
  )
  const place = locateSettings(objects, ctx.settingsDock?.target)
  const object = objects.find((item) => item.id === place.object) ?? objects[0]
  const tab = object.tabs.find((item) => item.id === place.tab) ?? object.tabs[0] ?? null
  const panel = objects.find((item) => item.id === PANEL_OBJECT) ?? objects[0]
  const layers = objects.filter((item) => item.kind === 'layer')
  // 页的次序以左边分类的次序为准（Q / E 切页、页号都按它）。
  const flat = segments(panel.tabs).flatMap(([, tabs]) => tabs)
  const go = (target: string) => ctx.dispatch({ type: 'settings', target })
  const close = () => ctx.dispatch({ type: 'settings', target: null })

  // 取消 = 还原成打开时的样子（照 TradingView 的 Cancel）。只管面板本体的字段；图层参数的还原原型里不做。
  const opened = useRef(ctx.instance.config.settings)
  const cancel = () => {
    const before = opened.current
    const now = ctx.instance.config.settings
    for (const key of new Set([...Object.keys(before), ...Object.keys(now)])) {
      if (before[key] === now[key]) continue
      const field = ctx.spec.fields?.find((item) => item.key === key)
      const value = key in before ? before[key] : field?.default
      if (value !== undefined) ctx.dispatch({ type: 'set', key, value: value as never })
    }
    close()
  }
  const changed = (() => {
    const before = opened.current
    const now = ctx.instance.config.settings
    let count = 0
    for (const key of new Set([...Object.keys(before), ...Object.keys(now)])) if (before[key] !== now[key]) count += 1
    return count
  })()

  const [query, setQuery] = useState('')
  const [hover, setHover] = useState<Hover>(null)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const body = useRef<HTMLDivElement>(null)
  // 长页（方案 C，或搜索时）：所有页一起渲染，一页一个带标题的小节。
  const long = variant === 'C' || query.trim() !== ''

  // 搜索：按行的文字筛，整节没有命中就连标题一起收起。
  useEffect(() => {
    const root = body.current
    if (!root) return
    const needle = query.trim().toLowerCase()
    for (const row of root.querySelectorAll<HTMLElement>('.kc-field'))
      row.hidden = needle !== '' && !row.textContent?.toLowerCase().includes(needle)
    for (const page of root.querySelectorAll<HTMLElement>('.sp-page'))
      page.hidden = needle !== '' && page.querySelector('.kc-field:not([hidden])') === null
  })

  const step = (delta: number) => {
    if (object.kind !== 'panel' || !tab) return
    const index = flat.findIndex((item) => item.id === tab.id)
    go(flat[(index + delta + flat.length) % flat.length].id)
  }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = (event.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]')
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault()
        cancel()
      } else if (!typing && event.key === '[') write(VARIANTS[(VARIANTS.findIndex(([id]) => id === variant) + 2) % 3][0])
      else if (!typing && event.key === ']') write(VARIANTS[(VARIANTS.findIndex(([id]) => id === variant) + 1) % 3][0])
      else if (!typing && (event.key === 'q' || event.key === 'Q')) step(-1)
      else if (!typing && (event.key === 'e' || event.key === 'E')) step(1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const drag = (event: PointerEvent<HTMLElement>) => {
    if (variant === 'B' || (event.target as HTMLElement).closest('button, input')) return
    const start = { x: event.clientX - offset.x, y: event.clientY - offset.y }
    const move = (next: globalThis.PointerEvent) => setOffset({ x: next.clientX - start.x, y: next.clientY - start.y })
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const point = (target: EventTarget) => {
    const row = (target as HTMLElement).closest?.('.kc-field')
    if (!row) return
    const name = row.querySelector('.kc-field-name')?.textContent ?? ''
    const note = row.querySelector('.kc-field-label small')?.textContent ?? ''
    if (name !== hover?.name) setHover({ name, note })
  }

  const title = ctx.spec.settingsHeading?.(ctx) ?? `${panelName}设置`
  const index = tab ? flat.findIndex((item) => item.id === tab.id) : -1
  const pages: ReactNode =
    object.kind === 'layer' ? (
      <section className="sp-page">
        <h3 className="sp-page-title">{object.name}</h3>
        <SettingsContent ctx={ctx} object={object} tab={null} onTarget={go} />
      </section>
    ) : long ? (
      flat.map((item) => (
        <section key={item.id} className="sp-page" id={`sp-${item.id}`}>
          <h3 className="sp-page-title">{item.name}</h3>
          <SettingsContent ctx={ctx} object={panel} tab={item} onTarget={go} />
        </section>
      ))
    ) : (
      <section className="sp-page" key={tab?.id}>
        <h3 className="sp-page-title">
          <span className="sp-page-no">{String(index + 1).padStart(2, '0')}</span>
          {tab?.name}
        </h3>
        <SettingsContent ctx={ctx} object={panel} tab={tab} onTarget={go} />
      </section>
    )

  const pick = (item: SettingsTab) => {
    if (variant === 'C' && !query) document.getElementById(`sp-${item.id}`)?.scrollIntoView({ block: 'start' })
    setQuery('')
    go(item.id)
  }
  let no = 0
  return createPortal(
    <div className={`sp-root is-${variant}`} data-live={ctx.instance.symbol ? 'yes' : 'no'}>
      {variant !== 'C' && <div className="sp-veil" onClick={cancel} />}
      <div
        className="sp-win"
        role="dialog"
        aria-label={title}
        style={{ transform: variant === 'B' ? undefined : `translate(${offset.x}px, ${offset.y}px)` }}
      >
        <header className="sp-head" onPointerDown={drag}>
          <div className="sp-title">
            <small>SETTINGS</small>
            <h2>{title}</h2>
          </div>
          <label className="sp-search">
            <Search />
            <input
              value={query}
              placeholder="搜索设置项"
              aria-label="搜索设置项"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <button type="button" className="sp-x" aria-label="关闭设置" onClick={cancel}>
            <X />
          </button>
        </header>
        <div className="sp-body">
          <nav className="sp-nav" aria-label="设置分类">
            {segments(panel.tabs).map(([name, tabs]) => (
              <div key={name} className="sp-seg">
                <span className="sp-seg-name">{name}</span>
                {tabs.map((item) => {
                  no += 1
                  const on = object.kind === 'panel' && !query && tab?.id === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`sp-cat${on ? ' is-on' : ''}`}
                      aria-current={on ? 'page' : undefined}
                      onClick={() => pick(item)}
                    >
                      <i>{String(no).padStart(2, '0')}</i>
                      <span>{item.name}</span>
                      <em>{item.groups.reduce((sum, group) => sum + group.fields.length, 0) || ''}</em>
                    </button>
                  )
                })}
              </div>
            ))}
            {layers.length > 0 && (
              <div className="sp-seg">
                <span className="sp-seg-name">图上的指标</span>
                {layers.map((item: SettingsObject) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`sp-cat${object.id === item.id ? ' is-on' : ''}`}
                    onClick={() => go(item.id)}
                  >
                    <i style={{ background: item.color }} className="sp-dot" />
                    <span>{item.name}</span>
                  </button>
                ))}
              </div>
            )}
          </nav>
          <div
            ref={body}
            className="sp-content"
            onMouseOver={(event) => point(event.target)}
            onFocus={(event) => point(event.target)}
          >
            {pages}
          </div>
          <aside className="sp-detail" aria-live="polite">
            <small>当前选项</small>
            <strong>{hover?.name ?? '把指针移到一项上'}</strong>
            <p>{hover?.note || (hover ? '这一项还没有写说明。' : '这里显示它是什么、改了会怎样。')}</p>
          </aside>
        </div>
        <footer className="sp-foot">
          <div className="sp-hint">
            <span className="sp-hint-desc">
              <b>{hover?.name}</b>
              {hover?.note}
            </span>
            <span className="sp-keys">
              <kbd>Q</kbd>
              <kbd>E</kbd>切分类<kbd>Esc</kbd>取消
            </span>
          </div>
          <span className={`sp-dirty${changed ? ' is-on' : ''}`}>{changed ? `已改 ${changed} 项` : '未改动'}</span>
          <button type="button" className="k-btn" onClick={cancel}>
            取消
          </button>
          <button type="button" className="k-btn pri" onClick={close}>
            确定
          </button>
        </footer>
      </div>
      {import.meta.env.DEV && (
        <div className="sp-switch" role="group" aria-label="原型方案">
          <button type="button" aria-label="上一个方案" onClick={() => write(VARIANTS[(VARIANTS.findIndex(([id]) => id === variant) + 2) % 3][0])}>
            <ChevronLeft />
          </button>
          <span>
            {variant} — {VARIANTS.find(([id]) => id === variant)?.[1]}
          </span>
          <button type="button" aria-label="下一个方案" onClick={() => write(VARIANTS[(VARIANTS.findIndex(([id]) => id === variant) + 1) % 3][0])}>
            <ChevronRight />
          </button>
        </div>
      )}
    </div>,
    document.body,
  )
}
