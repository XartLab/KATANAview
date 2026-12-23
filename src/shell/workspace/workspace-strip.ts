// SPDX-License-Identifier: AGPL-3.0-only
import { useLayoutEffect, useRef } from 'react'
import { symbolCode } from '../../panels/kit/symbol/symbol-identity'
import type { ConsoleWorkspace } from '../../workspace/model'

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
  return labels.map((label, index) =>
    labels.indexOf(label) === labels.lastIndexOf(label) ? label : `${index + 1} · ${label}`,
  )
}

export function useWorkspaceStrip(activeId: string | undefined, order: string) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const strip = ref.current
    if (!strip) return
    const current = strip.querySelector<HTMLElement>('.kc-tab-shell.active')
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
      observer.disconnect()
      strip.removeEventListener('wheel', wheel)
    }
  }, [activeId, order])
  return ref
}
