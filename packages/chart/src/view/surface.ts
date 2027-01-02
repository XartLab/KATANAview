// SPDX-License-Identifier: AGPL-3.0-only
// 图表的 DOM：一个根元素、两张叠着的画布（主层 + 上层）。
// 画布尺寸按设备像素对齐（照 lightweight-charts 的 device-pixel-content-box）：浏览器告诉我们这块区域正好占多少个物理像素，
// 画布就开多大，不再被拉伸重采样。175%、125% 这类非整数缩放下文字和 1px 线才清楚。

export type DeviceSize = { width: number; height: number }
/** 图表区域的 CSS 尺寸与设备像素比。 */
export type SurfaceSize = { width: number; height: number; dpr: number }

export type Surface = {
  root: HTMLDivElement
  main: HTMLCanvasElement
  overlay: HTMLCanvasElement
  mainCtx: CanvasRenderingContext2D
  overlayCtx: CanvasRenderingContext2D
  /** 按当前尺寸开画布；device 是 ResizeObserver 报的物理像素（没有时按 CSS × 缩放算）。 */
  measure(device?: DeviceSize): SurfaceSize
  dispose(): void
}

/** onResize：尺寸变了（带浏览器报的物理像素）；onFonts：网页字体载入完（之前画的是后备字体，要重画、重算坐标轴宽度）。 */
export function createSurface(
  container: HTMLElement,
  onResize: (device?: DeviceSize) => void,
  onFonts: () => void,
): Surface {
  const root = document.createElement('div')
  root.className = 'kv-chart'
  root.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden;touch-action:none;user-select:none'
  const main = document.createElement('canvas')
  const overlay = document.createElement('canvas')
  for (const canvas of [main, overlay]) {
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block'
    // 两块画布没有可读内容，对读屏隐藏；名字与摘要由宿主挂在外层容器上（#474）。
    canvas.setAttribute('aria-hidden', 'true')
    root.append(canvas)
  }
  overlay.style.cursor = 'crosshair'
  container.append(root)

  let observed: DOMRectReadOnly | undefined
  let resizing = false
  let settle = 0
  function measure(device?: DeviceSize): SurfaceSize {
    let rect: { width: number; height: number } = observed ?? root.getBoundingClientRect()
    // 祖先做了 transform: scale 时这个框是缩过的：按版面尺寸开画布，缩放交给合成器。
    if (!observed && root.offsetWidth > 0 && Math.abs(rect.width - root.offsetWidth) > 1)
      rect = { width: root.offsetWidth, height: root.offsetHeight }
    const dpr = window.devicePixelRatio || 1
    // 浏览器给的物理像素只用来修正取整误差；跟「CSS 尺寸 × 缩放」差得多（比如模拟缩放时它按 1 倍报）就不信它。
    const fit = (reported: number | undefined, css: number) =>
      reported !== undefined && Math.abs(reported - css * dpr) <= 2 ? reported : Math.round(css * dpr)
    const width = fit(device?.width, rect.width)
    const height = fit(device?.height, rect.height)
    // 分隔线拖动时按可见尺寸排版。两轴分别复用底图，扩容最多预留到窗口大小，松手后收回。
    const capacity = (size: number, current: number, viewport: number) =>
      resizing && width && height
        ? Math.max(size, size <= current ? current : Math.min(current * 2, Math.ceil(viewport * dpr)))
        : size
    const bufferWidth = capacity(width, main.width, window.innerWidth)
    const bufferHeight = capacity(height, main.height, window.innerHeight)
    const cssWidth = bufferWidth === width ? '100%' : `${bufferWidth / dpr}px`
    const cssHeight = bufferHeight === height ? '100%' : `${bufferHeight / dpr}px`
    for (const canvas of [main, overlay]) {
      if (canvas.width !== bufferWidth) canvas.width = bufferWidth
      if (canvas.height !== bufferHeight) canvas.height = bufferHeight
      if (canvas.style.width !== cssWidth) canvas.style.width = cssWidth
      if (canvas.style.height !== cssHeight) canvas.style.height = cssHeight
    }
    return { width: Math.max(0, width / dpr), height: Math.max(0, height / dpr), dpr }
  }

  // 指针拖动时两次移动间可能跨过若干帧，停顿不等于松手。分隔线在图表外，监听所属文档。
  const doc = root.ownerDocument
  const events = new AbortController()
  const options = { capture: true, signal: events.signal }
  let pointer: number | undefined
  let device: DeviceSize | undefined
  function release() {
    pointer = undefined
    if (resizing) scheduleSettle()
  }
  function scheduleSettle() {
    cancelAnimationFrame(settle)
    if (pointer !== undefined) return
    settle = requestAnimationFrame(() => {
      settle = requestAnimationFrame(() => {
        resizing = false
        if (main.style.width !== '100%' || main.style.height !== '100%') onResize(device)
      })
    })
  }
  doc.addEventListener(
    'pointerdown',
    (event) => {
      if (event.isPrimary && event.button === 0) pointer = event.pointerId
    },
    options,
  )
  const end = (event: PointerEvent) => {
    if (event.pointerId === pointer) release()
  }
  doc.addEventListener('pointerup', end, options)
  doc.addEventListener('pointercancel', end, options)
  doc.defaultView?.addEventListener('blur', release, options)
  const observer = new ResizeObserver((entries) => {
    observed = entries[entries.length - 1]?.contentRect
    const box = entries[entries.length - 1]?.devicePixelContentBoxSize?.[0]
    device = box ? { width: box.inlineSize, height: box.blockSize } : undefined
    resizing = true
    onResize(device)
    scheduleSettle()
  })
  try {
    observer.observe(root, { box: 'device-pixel-content-box' })
  } catch {
    observer.observe(root)
  }
  document.fonts?.addEventListener?.('loadingdone', onFonts)

  return {
    root,
    main,
    overlay,
    // 不透明画布：Chrome 才给文字做子像素抗锯齿（跟页面文字一样清楚），透明画布只有灰度抗锯齿。主层每帧铺满底色；上层要透出主层，保持透明。
    mainCtx: main.getContext('2d', { alpha: false })!,
    overlayCtx: overlay.getContext('2d')!,
    measure,
    dispose() {
      cancelAnimationFrame(settle)
      events.abort()
      observer.disconnect()
      document.fonts?.removeEventListener?.('loadingdone', onFonts)
      root.remove()
    },
  }
}
