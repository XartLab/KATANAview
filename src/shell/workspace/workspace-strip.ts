// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef, QUOTES } from '@katanaview/market/catalog'
import { useLayoutEffect, useRef } from 'react'
import { symbolCode } from '../../panels/kit/symbol/symbol-identity'
import type { ConsoleWorkspace } from '../../workspace/model'
import type { ConsoleController } from '../../workspace/store'
import { installTabDrag } from './workspace-tab-drag'

/** 目录尚未返回时，已保存的现货和永续仍可按场所和计价货币识别币种。 */
export function workspaceAsset(ref: string, listedBase?: string) {
  if (listedBase) return listedBase
  const { code, venue } = parseSymbolRef(ref)
  if (!venue?.classes.includes('crypto')) return null
  const pair = code.replace(/\.P$/, '')
  const quote = QUOTES.find((unit) => pair.endsWith(unit))
  return quote ? pair.slice(0, -quote.length).replace(/[-_/ ]$/, '') : null
}

// 限在标签上消歧，不改存档名和重命名时的草稿。
export function tabLabels(workspaces: readonly ConsoleWorkspace[], nameOf: (item: ConsoleWorkspace) => string) {
  const names = workspaces.map(nameOf)
  const labels = workspaces.map((item, index) => {
    const name = names[index]
    if (names.indexOf(name) === names.lastIndexOf(name)) return name
    const widgets = item.layout.panes.flatMap((pane) => pane.widgets)
    const symbol = widgets.find((widget) => widget.kind === 'chart' && widget.symbol)?.symbol
    return symbol ? `${symbolCode(symbol)} · ${name}` : name
  })
  return labels.map((label, index) => {
    if (labels.indexOf(label) === labels.lastIndexOf(label)) return label
    const sameName = labels.filter((_, i) => names[i] === names[index])
    const base = sameName.every((other) => other === label) ? names[index] : label
    const ordinal = labels.slice(0, index + 1).filter((other) => other === label).length
    return `${ordinal} · ${base}`
  })
}

export function useWorkspaceStrip(controller: ConsoleController, activeId: string | undefined, order: string) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const strip = ref.current
    if (!strip) return
    const current = strip.querySelector<HTMLElement>('.kc-tab-shell.active')
    const stopDrag = installTabDrag(strip, controller)
    const reveal = () => current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(strip)
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey || event.deltaX || strip.scrollWidth <= strip.clientWidth) return
      event.preventDefault()
      strip.scrollLeft += event.deltaY
    }
    strip.addEventListener('wheel', wheel, { passive: false })
    return () => {
      stopDrag()
      observer.disconnect()
      strip.removeEventListener('wheel', wheel)
    }
  }, [controller, activeId, order])
  return ref
}
