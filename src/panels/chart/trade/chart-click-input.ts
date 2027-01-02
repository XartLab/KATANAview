// SPDX-License-Identifier: AGPL-3.0-only
/** picking：走法散开着，这时点图是挑走法，不能同一下又下单。 */
export function tradingPlot(
  plot: HTMLElement | null,
  reviewing: boolean,
  drawing: boolean,
  cursor: unknown,
  picking: boolean,
) {
  return reviewing || drawing || picking || cursor === 'eraser' ? null : plot
}

// 引擎自己捕获指针并平移。只观察手势，不抢捕获；一旦挪动，拖回原点也不能下单。
export function bindChartClickInput(
  plot: HTMLElement,
  surface: HTMLElement,
  options: {
    enabled: boolean
    onHold: (held: boolean) => void
    /** key 说明这一下会下什么单；按下和松开时不一样就不下。 */
    orderAt: (event: PointerEvent) => { key: string; run: () => void } | null
  },
) {
  const win = plot.ownerDocument.defaultView!
  let held = false
  let press: PointerEvent | null = null
  let pressed = ''
  const cancel = () => {
    press = null
  }
  const release = () => {
    if (!held) return
    held = false
    cancel()
    options.onHold(false)
  }
  const blur = () => {
    cancel()
    release()
  }
  const down = (event: KeyboardEvent) => {
    if (
      event.target !== plot ||
      event.code !== 'Space' ||
      event.isComposing ||
      event.defaultPrevented ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey
    )
      return
    event.preventDefault()
    if (event.repeat || held || options.enabled) return
    held = true
    options.onHold(true)
  }
  const up = (event: KeyboardEvent) => {
    if (event.code === 'Space') release()
  }
  const start = (event: PointerEvent) => {
    cancel()
    if (
      !(options.enabled || held) ||
      event.pointerType !== 'mouse' ||
      (event.button !== 0 && event.button !== 2) ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    )
      return
    const order = options.orderAt(event)
    if (!order) return
    press = event
    pressed = order.key
  }
  const move = (event: PointerEvent) => {
    if (
      press &&
      (event.pointerId !== press.pointerId ||
        event.clientX !== press.clientX ||
        event.clientY !== press.clientY ||
        event.shiftKey)
    )
      cancel()
  }
  // 引擎在 pointerup 内补发的 contextmenu 没有 shiftKey。保留按下资格到冒泡阶段，菜单只负责分流。
  const menu = (event: MouseEvent) => {
    if (press?.button !== 2 || event.button !== 2 || event.shiftKey) return
    event.preventDefault()
    event.stopPropagation()
  }
  const finish = (event: PointerEvent) => {
    const candidate = press
    cancel()
    if (!candidate || candidate.button !== event.button || candidate.target !== event.target) return
    const order = options.orderAt(event)
    // 按住的时候行情动了，买卖方向或价格变了：看到的不是要下的，取消
    if (order?.key === pressed) order.run()
  }
  const controller = new AbortController()
  const { signal } = controller
  plot.addEventListener('keydown', down, { signal })
  win.addEventListener('keyup', up, { signal, capture: true })
  win.addEventListener('blur', blur, { signal })
  plot.addEventListener('blur', release, { signal })
  surface.addEventListener('pointerdown', start, { signal, capture: true })
  surface.addEventListener('pointermove', move, { signal, capture: true })
  surface.addEventListener('pointerup', move, { signal, capture: true })
  surface.addEventListener('pointerup', finish, { signal })
  surface.addEventListener('pointercancel', cancel, { signal })
  surface.addEventListener('contextmenu', menu, { signal })
  return () => {
    controller.abort()
    blur()
  }
}
