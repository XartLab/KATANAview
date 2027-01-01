// SPDX-License-Identifier: AGPL-3.0-only
// 一处毛病是哪个组件画的：从元素往上读 React 的组件链和样式类名，给 scripts/sweep/causes.mjs 归根因。

/** comps 从里到外；cls 是自己或最近上层带 kc- 前缀的类名，没有时为空。 */
export type Owner = { comps: string[]; cls: string; token?: string }
export type OwnerWindow = { sweepOwner: (el: Element | null) => Owner; sweepInner: (el: Element) => Element }

/** 装在页面脚本之前（page.addInitScript）。测试台打包不压缩，组件名是源码里的名字；重名时打包器会加 $1，去掉。 */
export function installOwner() {
  const w = window as unknown as OwnerWindow
  type Fiber = { return: Fiber | null; type: unknown }
  const nameOf = (type: unknown): string => {
    if (typeof type === 'function') return (type as { displayName?: string }).displayName ?? type.name
    if (typeof type !== 'object' || type === null) return ''
    const { displayName, render, type: inner } = type as { displayName?: string; render?: unknown; type?: unknown }
    return displayName ?? nameOf(render ?? inner)
  }
  /** 只装着一个元素的框一层层剥开：排版用的格子不背锅，算里面那个件的。 */
  w.sweepInner = (el) => {
    let inner = el
    while (inner.children.length === 1) inner = inner.children[0]
    return inner
  }
  w.sweepOwner = (el) => {
    const comps: string[] = []
    let cls = ''
    for (let e = el; e && e.id !== 'pane'; e = e.parentElement) {
      cls = [...e.classList].find((c) => c.startsWith('kc-')) ?? ''
      if (cls) break
    }
    let host = el
    let fiber: Fiber | null = null
    while (host && !fiber) {
      const key = Object.keys(host).find((k) => k.startsWith('__reactFiber$'))
      if (key) fiber = (host as unknown as Record<string, Fiber>)[key]
      else host = host.parentElement
    }
    // 30 层够走出一个组件连同它里面的基础件；再往外是面板外壳，跟这处毛病无关。
    for (let depth = 0; fiber && comps.length < 30 && depth < 400; fiber = fiber.return, depth++) {
      const name = nameOf(fiber.type).replace(/\$\d+$/, '')
      if (/^[A-Z][A-Za-z0-9]+$/.test(name) && comps.at(-1) !== name) comps.push(name)
    }
    return { comps, cls }
  }
}

/** 面板里出现过的组件和类名：PR 上靠它找「改了这个文件要查哪些面板」。 */
export function panelInventory(): { comps: string[]; classes: string[]; blank: boolean } {
  const { sweepOwner } = window as unknown as OwnerWindow
  const root = document.querySelector('#pane')
  const comps = new Set<string>()
  const classes = new Set<string>()
  for (const el of root?.querySelectorAll('*') ?? []) {
    for (const c of el.classList) if (c.startsWith('kc-')) classes.add(c)
    for (const name of sweepOwner(el).comps) comps.add(name)
  }
  const body = document.querySelector<HTMLElement>('#pane')
  const drawn = [...(body?.querySelectorAll('canvas, svg, img, iframe, input') ?? [])].some((e) => {
    const r = e.getBoundingClientRect()
    return r.width > 1 && r.height > 1
  })
  return {
    comps: [...comps].sort(),
    classes: [...classes].sort(),
    blank: !body || (body.innerText.trim() === '' && !drawn),
  }
}
