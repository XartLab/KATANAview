// SPDX-License-Identifier: LicenseRef-KoiPond-Attribution
// 上游路径：src/app/components/koi-pond/koi-pond.tsx（PondEngine），取自 2233admin/portfolio@3d8c838（基底是 Dao-Ho/Design-Portfolio）；本地改动见 README.md。
import { enterMood, HEARTBEAT_EVERY_MS, type PondMood } from './mood'
import { KoiRenderer, type Palette } from './renderer'
import { waveProgress, World, type Box } from './world'

const STEP = 1 / 60
const MAX_STEPS = 4
const INTERACTIVE = "a, button, input, textarea, select, label, [role='button'], [data-koi-ignore]"
// Content over the pond carries this attribute; koi steer around it and fade beneath it.
const AVOID_TARGETS = '[data-koi-avoid]'
// Re-measure the content boxes this often, in frames, to follow layout shifts and entrance animations.
const MEASURE_EVERY_FRAMES = 30
// Content boxes closer than this merge; 12px keeps each text line its own box so koi can swim between lines (用户 2026-10-28 定).
const MERGE_GAP_PX = 12

function mergeNearby(boxes: Box[]) {
  const merged: Box[] = []
  for (const b of [...boxes].sort((p, q) => p.top - q.top)) {
    const near = merged.find(
      (m) => b.top - m.bottom < MERGE_GAP_PX && b.left - m.right < MERGE_GAP_PX && m.left - b.right < MERGE_GAP_PX,
    )
    if (!near) {
      merged.push({ ...b })
      continue
    }
    near.left = Math.min(near.left, b.left)
    near.right = Math.max(near.right, b.right)
    near.bottom = Math.max(near.bottom, b.bottom)
  }
  return merged
}

export interface PondEngineOptions {
  palette: Palette
  /** Paint the palette's background under the pond, so the canvas is opaque. */
  backdrop?: boolean
  /** Let the koi leap now and then on their own (every 25 to 60 seconds). */
  leaps?: boolean
  /** Chance that the pond also holds a golden koi; see `World`. */
  goldenChance?: number
  /** Called every frame of a splash with how far the front has gone, 0 to 1. */
  onSplashProgress?: (progress: number) => void
}

export class PondEngine {
  private world: World
  private renderer: KoiRenderer
  private raf = 0
  private last = 0
  private acc = 0
  private frames = 0
  private lastPointerTime = 0
  private visible = true
  private disposed = false
  private moodTimer: ReturnType<typeof setInterval> | null = null
  private mood: PondMood | null = null
  private anchor: string | undefined
  private splashing: Promise<void> | null = null
  private finishSplash: (() => void) | null = null
  private onSplashProgress?: (progress: number) => void
  private resizeObserver = new ResizeObserver(() => this.resize())
  private intersectionObserver = new IntersectionObserver(([entry]) => {
    this.visible = entry.isIntersecting
    this.schedule()
  })

  private canvas: HTMLCanvasElement
  constructor(canvas: HTMLCanvasElement, options: PondEngineOptions) {
    this.canvas = canvas
    this.world = new World({ goldenChance: options.goldenChance })
    this.world.autoLeap = options.leaps ?? false
    this.onSplashProgress = options.onSplashProgress
    this.renderer = new KoiRenderer(canvas, options.palette)
    this.renderer.setBackdrop(options.backdrop ?? false)
    this.resizeObserver.observe(canvas)
    this.intersectionObserver.observe(canvas)
    window.addEventListener('pointermove', this.onPointerMove, { passive: true })
    window.addEventListener('click', this.onClick)
    document.documentElement.addEventListener('pointerleave', this.onPointerLeave)
    window.addEventListener('blur', this.onPointerLeave)
    this.resize()
    this.schedule()
  }

  destroy() {
    this.disposed = true
    cancelAnimationFrame(this.raf)
    this.clearMood()
    this.resizeObserver.disconnect()
    this.intersectionObserver.disconnect()
    window.removeEventListener('pointermove', this.onPointerMove)
    window.removeEventListener('click', this.onClick)
    document.documentElement.removeEventListener('pointerleave', this.onPointerLeave)
    window.removeEventListener('blur', this.onPointerLeave)
  }

  setPalette(palette: Palette) {
    this.renderer.setPalette(palette)
  }

  setBackdrop(on: boolean) {
    this.renderer.setBackdrop(on)
  }

  /** Where mood events happen, in canvas space: the centre of the anchor element, else the canvas centre. */
  private anchorPoint() {
    const origin = this.canvas.getBoundingClientRect()
    const el = document.querySelector(this.anchor ?? AVOID_TARGETS)
    if (!el) return { x: origin.width / 2, y: origin.height / 2 }
    const b = el.getBoundingClientRect()
    return { x: (b.left + b.right) / 2 - origin.left, y: (b.top + b.bottom) / 2 - origin.top }
  }

  /** Let the koi leap now and then on their own (every 25 to 60 seconds). */
  setLeaps(on: boolean) {
    this.world.autoLeap = on
  }

  /** Add the golden koi now, unless there already is one. */
  spawnGolden() {
    if (this.splashing || this.disposed) return false
    return this.world.spawnGolden()
  }

  /** Make one koi leap right now: one near the surface if there is one. */
  leap() {
    if (this.splashing || this.disposed) return false
    return this.world.leap()
  }

  /**
   * A stone dropped at the anchor: a shock front washes the pond away from there outward, so what lies under the
   * canvas is uncovered from the middle. Resolves once the whole canvas is clear, after which the engine has
   * stopped and released its listeners; later calls do nothing and resolve at once.
   */
  splash(): Promise<void> {
    if (this.splashing) return this.splashing
    if (this.disposed) return Promise.resolve()
    this.clearMood()
    const { x, y } = this.anchorPoint()
    this.world.splash(x, y)
    this.splashing = new Promise<void>((resolve) => {
      this.finishSplash = resolve
    })
    return this.splashing
  }

  /** The front has crossed the pond: leave the canvas transparent and stop everything. */
  private endSplash() {
    this.renderer.clear()
    this.destroy()
    this.onSplashProgress?.(1)
    this.finishSplash?.()
    this.finishSplash = null
  }

  private clearMood() {
    if (this.moodTimer !== null) clearInterval(this.moodTimer)
    this.moodTimer = null
    this.world.setUnease(0)
  }

  /**
   * Act out a connection state at the anchor. Entering a state fires its one-off event, and the previous state's
   * lasting effects (the heartbeat timer, unrest) are cleared first. Re-sending the same mood does nothing.
   */
  setMood(mood: PondMood, anchor?: string) {
    if (this.splashing || this.disposed) return
    if (mood === this.mood && anchor === this.anchor) return
    this.mood = mood
    this.anchor = anchor
    this.clearMood()
    const beat = () => {
      const p = this.anchorPoint()
      enterMood(this.world, mood, p.x, p.y)
    }
    beat()
    if (mood === 'checking') this.moodTimer = setInterval(beat, HEARTBEAT_EVERY_MS)
  }

  private resize() {
    const rect = this.canvas.getBoundingClientRect()
    if (rect.width < 1 || rect.height < 1) return
    this.renderer.resize(rect.width, rect.height, Math.min(window.devicePixelRatio || 1, 2))
    this.world.resize(rect.width, rect.height)
    this.measureContent()
  }

  private schedule = () => {
    cancelAnimationFrame(this.raf)
    if (this.disposed || !this.visible) return
    this.last = performance.now()
    this.raf = requestAnimationFrame(this.frame)
  }

  private measureContent() {
    const origin = this.canvas.getBoundingClientRect()
    const measured = Array.from(document.querySelectorAll(AVOID_TARGETS), (el) => {
      const b = el.getBoundingClientRect()
      return {
        left: b.left - origin.left,
        top: b.top - origin.top,
        right: b.right - origin.left,
        bottom: b.bottom - origin.top,
      }
    })
    const boxes = mergeNearby(measured)
    this.renderer.setDimBoxes(boxes)
    this.world.avoid = boxes
  }

  private frame = (now: number) => {
    const dt = Math.min(0.1, (now - this.last) / 1000)
    this.last = now
    this.acc += dt
    let steps = 0
    while (this.acc >= STEP && steps < MAX_STEPS) {
      this.world.step(STEP)
      this.acc -= STEP
      steps++
    }
    if (steps === MAX_STEPS) this.acc = 0
    if (++this.frames % MEASURE_EVERY_FRAMES === 0) this.measureContent()
    this.renderer.render(this.world, dt)
    const wave = this.world.wave
    if (wave) {
      const p = waveProgress(wave, this.world.time)
      if (p >= 1) {
        this.endSplash()
        return
      }
      this.onSplashProgress?.(p)
    }
    this.raf = requestAnimationFrame(this.frame)
  }

  private toLocal(e: MouseEvent) {
    const rect = this.canvas.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    return { x, y, inside: x >= 0 && y >= 0 && x <= rect.width && y <= rect.height }
  }

  private onPointerMove = (e: PointerEvent) => {
    const { x, y, inside } = this.toLocal(e)
    const p = this.world.pointer
    const elapsed = Math.max(1, e.timeStamp - this.lastPointerTime) / 1000
    const speed = Math.hypot(x - p.x, y - p.y) / elapsed
    p.speed += (Math.min(speed, 5000) - p.speed) * 0.5
    this.lastPointerTime = e.timeStamp
    p.x = x
    p.y = y
    p.active = inside && e.pointerType !== 'touch'
  }

  // Clicks on empty space drop food; links, buttons, and text selection are left alone.
  private onClick = (e: MouseEvent) => {
    // The path recorded at dispatch, not target.closest(): a control that re-renders as it's clicked (an icon button
    // that swaps its icon) can leave the target detached, with no ancestors left to find the button through.
    if (this.splashing) return
    if (e.composedPath().some((n) => n instanceof Element && n.matches(INTERACTIVE))) return
    if (window.getSelection()?.toString()) return
    const { x, y, inside } = this.toLocal(e)
    if (!inside) return
    // A click on the golden koi startles it instead of feeding.
    if (this.world.pokeGolden(x, y, this.renderer.cellWidth)) return
    this.world.feed(x, y)
  }

  private onPointerLeave = () => {
    this.world.pointer.active = false
    this.world.pointer.speed = 0
  }
}
