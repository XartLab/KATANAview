// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 动画中途反向打断检查（interrupt）：仅针对标签页（[role=tab]）、折叠区（[aria-expanded]/summary）
// 与浮层/弹层（[aria-haspopup]/[data-state]）控件（严禁点击下单/平仓/撤单/急停），先完整触发一次标定起止位置，
// 再触发并在半程反向操作，逐帧采样位移、尺寸、旋转与透明度，查四类问题：
//   - interrupt-snapped-to-end：反向时先瞬间跳到终点再回退；
//   - interrupt-snapped-to-start：反向时瞬间跳回起点，未从当前帧平滑衔接；
//   - interrupt-jump：反向前后 3 帧内单帧步长超过 max(3×中位步长, 4px) 或透明度跳变 > max(3×中位, 0.15)；
//   - interrupt-ignored：动画进行中屏蔽了反向输入，继续跑到终点或滞留不回。
// 若未测到任何可反向动画控件（0 条实际测量），一律报 interrupt-not-measured（status: 'not-measured'），不算通过（#3739）。
//
// 改编自 XartLab/design-pipeline（MIT，Copyright (c) 2026，提交 d5efbc2265e0feefa29c7a5385b5459f429a6fcd，
// 2026-12-31 读取）的 skill/scripts/interrupt-core.cjs 与 skill/scripts/capture-interrupt.cjs，
// 由 Puppeteer 改写为 Playwright TypeScript；完整 MIT 许可证文本见根目录 THIRD_PARTY_NOTICES.md。
import type { Page } from '@playwright/test'
import { isUnsafeTradeControl, type CheckSummary, type SweepFinding, type TradeControlInfo } from './sweep-safety'

export const JUMP_RATIO = 3
export const MIN_JUMP_PX = 4
export const MIN_JUMP_OPACITY = 0.15
export const RUN_ON_MARGIN = 0.1
export const RETURN_JUMP = 0.7
export const MAX_MS = 2000

const SCOPED_TRIGGER_SELECTOR = '[role="tab"], [aria-expanded], [aria-haspopup], summary, [data-state]'
const DEFAULT_MAX_TARGETS = 8
const ANIM_START_WAIT_MS = 80

export type FrameSample = {
  x: number
  y: number
  w: number
  h: number
  a: number
  opacity: number
}

export type TimedFrames = {
  t: number
  els: (FrameSample | null)[]
}

export type InterruptFindingItem = {
  code: 'interrupt-snapped-to-end' | 'interrupt-snapped-to-start' | 'interrupt-jump' | 'interrupt-ignored'
  measured: Record<string, number>
}

export type InterruptAnalysis = {
  status: 'passed' | 'failed' | 'static' | 'unmeasured'
  reason?: string
  progressAtInterrupt?: number
  expectedStepPx?: number
  findings: InterruptFindingItem[]
}

type InterruptCandidate = {
  key: string
  reverseKey: string | null
  label: string
  info: TradeControlInfo
}

type AnimStartInfo = {
  count: number
  duration: number
  keyframes: boolean
  begun: number
}

type SamplerState = {
  frames: TimedFrames[]
  run: boolean
  targets: Element[]
  anims: Animation[]
  input: number[]
  pre: Set<Animation>
  cleanup: () => void
}

type InterruptWindow = Window & {
  __dpInt?: SamplerState
  __dpIntWait?: (frac: number, dur: number) => Promise<number>
  __dpIntStartAndSample?: (maxWaitMs: number) => Promise<AnimStartInfo>
  __dpIntStop?: () => TimedFrames[]
}

const centre = (s: FrameSample) => ({ x: s.x + s.w / 2, y: s.y + s.h / 2 })
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y)
const sizeDelta = (a: FrameSample, b: FrameSample) => Math.max(Math.abs(a.w - b.w), Math.abs(a.h - b.h))

export function geoStep(a: FrameSample, b: FrameSample): number {
  const turn = Math.abs((((((b.a || 0) - (a.a || 0)) % 360) + 540) % 360) - 180)
  if (turn > 0.01 || a.a || b.a) {
    return Math.max(dist(centre(a), centre(b)), ((turn * Math.PI) / 180) * (Math.max(a.w, a.h, b.w, b.h) / 2))
  }
  return Math.max(dist(centre(a), centre(b)), sizeDelta(a, b))
}

const travel = (p: FrameSample, q: FrameSample) => Math.max(geoStep(p, q), Math.abs(p.opacity - q.opacity) * 100)

function median(xs: number[]): number {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export function analyzeInterrupt({
  start,
  end,
  frames,
  reverseAt,
  times,
  reference,
  exit,
  exitTimes,
}: {
  start: FrameSample
  end: FrameSample
  frames: FrameSample[]
  reverseAt: number
  times?: number[]
  reference?: { t: number; s: FrameSample }[]
  exit?: FrameSample[]
  exitTimes?: number[]
}): InterruptAnalysis {
  const span = Math.max(geoStep(start, end), 0)
  const fade = Math.abs(start.opacity - end.opacity)
  if (span < 1 && fade < 0.05) {
    return { status: 'static', reason: 'the state change does not move or fade this element', findings: [] }
  }
  if (!Array.isArray(frames) || reverseAt < 2 || reverseAt >= frames.length) {
    return { status: 'unmeasured', reason: 'not enough frames around the reversal', findings: [] }
  }

  const before = frames.slice(0, reverseAt)
  const steps = before.slice(1).map((f, i) => geoStep(before[i], f))
  const fadeSteps = before.slice(1).map((f, i) => Math.abs(f.opacity - before[i].opacity))
  const exitList = exit ?? []
  const exitSteps = exitList.slice(1).map((f, i) => geoStep(exitList[i], f))
  const exitFades = exitList.slice(1).map((f, i) => Math.abs(f.opacity - exitList[i].opacity))
  const exitMoving = exitSteps.filter((d) => d > 0.01)
  const exitFadeMoving = exitFades.filter((d) => d > 0.001)
  // 只有完整退场本身是多帧平滑动画（>= 2 个有效步长且无单帧跨 >= RETURN_JUMP 行程的瞬跳）时，
  // 才把退场速度计入正常上限；无退场动画的 1 帧瞬跳若计入中位步长，会把 limit 抬成 3×span 导致漏报。
  const exitHasSmoothGeo = exitMoving.length >= 2 && (span < 1 || Math.max(...exitMoving) < span * RETURN_JUMP)
  const exitHasSmoothFade =
    exitFadeMoving.length >= 2 && (fade < 0.05 || Math.max(...exitFadeMoving) < fade * RETURN_JUMP)
  const expected = Math.max(median(steps.filter((d) => d > 0.01)), exitHasSmoothGeo ? median(exitMoving) : 0)
  const expectedFade = Math.max(
    median(fadeSteps.filter((d) => d > 0.001)),
    exitHasSmoothFade ? median(exitFadeMoving) : 0,
  )
  const limit = Math.max(JUMP_RATIO * expected, MIN_JUMP_PX)
  const fadeLimit = Math.max(JUMP_RATIO * expectedFade, MIN_JUMP_OPACITY)

  const validTimes = Array.isArray(times) && times.length >= frames.length ? times : null
  const validExitTimes = Array.isArray(exitTimes) && exitTimes.length >= exitList.length ? exitTimes : null
  let expectedRate = 0
  let expectedFadeRate = 0
  let maxEffDt = 34
  if (validTimes) {
    const ts = validTimes
    const beforeDts = before.slice(1).map((_, i) => Math.max(ts[i + 1] - ts[i], 1))
    const medDt = median(beforeDts) || 16.7
    maxEffDt = Math.max(medDt * 2, 34)
    const beforeRates = steps.map((s, i) => (s > 0.01 ? s / beforeDts[i] : 0)).filter((r) => r > 0)
    const beforeFadeRates = fadeSteps.map((s, i) => (s > 0.001 ? s / beforeDts[i] : 0)).filter((r) => r > 0)
    let exitRate = 0
    let exitFadeRate = 0
    if (exitHasSmoothGeo) {
      if (validExitTimes) {
        const ets = validExitTimes
        const exRates = exitSteps
          .map((s, i) => (s > 0.01 ? s / Math.max(ets[i + 1] - ets[i], 1) : 0))
          .filter((r) => r > 0)
        exitRate = median(exRates)
      } else {
        exitRate = median(exitMoving) / medDt
      }
    }
    if (exitHasSmoothFade) {
      if (validExitTimes) {
        const ets = validExitTimes
        const exFadeRates = exitFades
          .map((s, i) => (s > 0.001 ? s / Math.max(ets[i + 1] - ets[i], 1) : 0))
          .filter((r) => r > 0)
        exitFadeRate = median(exFadeRates)
      } else {
        exitFadeRate = median(exitFadeMoving) / medDt
      }
    }
    expectedRate = Math.max(median(beforeRates), exitRate)
    expectedFadeRate = Math.max(median(beforeFadeRates), exitFadeRate)
  }

  const last = before[before.length - 1]
  const probeEnd = Math.min(frames.length, reverseAt + 3)
  let jump = 0
  let jumpFade = 0
  let jumped = false
  let prev = last
  let landed = frames[reverseAt]
  let worst = -1
  let reportedLimit = limit
  for (let k = reverseAt; k < probeEnd; k += 1) {
    const f = frames[k]
    const step = geoStep(prev, f)
    const fadeStep = Math.abs(f.opacity - prev.opacity)
    let stepLimit = limit
    let stepFadeLimit = fadeLimit
    if (validTimes) {
      const dt = Math.max(validTimes[k] - validTimes[k - 1], 1)
      const effDt = Math.min(dt, maxEffDt)
      stepLimit = Math.max(JUMP_RATIO * expectedRate * effDt, MIN_JUMP_PX)
      stepFadeLimit = Math.max(JUMP_RATIO * expectedFadeRate * effDt, MIN_JUMP_OPACITY)
    }
    const score = Math.max(step / stepLimit, fadeStep / stepFadeLimit)
    if (score > worst) {
      worst = score
      landed = f
      reportedLimit = stepLimit
    }
    if (step > stepLimit || fadeStep > stepFadeLimit) jumped = true
    jump = Math.max(jump, step)
    jumpFade = Math.max(jumpFade, fadeStep)
    prev = f
  }

  const progress = (s: FrameSample): number => {
    const geo = span >= 1 ? geoStep(start, s) / span : null
    const op = fade > 0.05 ? Math.abs(s.opacity - start.opacity) / fade : null
    return geo === null ? (op ?? 0) : op === null ? geo : Math.min(geo, op)
  }
  const at = progress(last)
  const after = progress(landed)
  const final = progress(frames[frames.length - 1])

  const findings: InterruptFindingItem[] = []
  let skipped: { ms: number; progressAfter: number; progressUninterrupted: number } | null = null
  if (!jumped && at < 0.85 && validTimes && reference && reference.length > 0) {
    for (let k = reverseAt; k < probeEnd; k += 1) {
      const t = validTimes[k]
      const ref = reference.filter((r) => r.t <= t).at(-1) ?? reference[0]
      const p = progress(frames[k])
      const expectP = progress(ref.s)
      if (p >= 0.98 && expectP < 0.9) {
        skipped = { ms: Math.round(t), progressAfter: +p.toFixed(2), progressUninterrupted: +expectP.toFixed(2) }
        break
      }
    }
  }
  if (skipped) {
    findings.push({ code: 'interrupt-snapped-to-end', measured: { progressBefore: +at.toFixed(2), ...skipped } })
  }
  let snappedBack: { ms: number; progressAfter: number } | null = null
  if (!jumped && at >= 0.25 && validTimes && !exitHasSmoothGeo && !exitHasSmoothFade) {
    const forwardMs = Math.max(validTimes[reverseAt - 1] - validTimes[0], 1)
    for (let k = reverseAt; k < Math.min(frames.length, reverseAt + 2); k += 1) {
      const p = progress(frames[k])
      const returnMs = Math.max(validTimes[k] - validTimes[reverseAt - 1], 1)
      if (p <= 0.02 && returnMs < forwardMs * 0.5) {
        snappedBack = { ms: Math.round(returnMs), progressAfter: +p.toFixed(2) }
        break
      }
    }
  }
  if (snappedBack) {
    findings.push({ code: 'interrupt-snapped-to-start', measured: { progressBefore: +at.toFixed(2), ...snappedBack } })
  }
  if (jumped) {
    const code =
      after >= 0.9 && at < 0.85
        ? 'interrupt-snapped-to-end'
        : after <= 0.1 && at > 0.15
          ? 'interrupt-snapped-to-start'
          : 'interrupt-jump'
    findings.push({
      code,
      measured: {
        px: +jump.toFixed(1),
        opacity: +jumpFade.toFixed(2),
        limitPx: +reportedLimit.toFixed(1),
        progressBefore: +at.toFixed(2),
        progressAfter: +after.toFixed(2),
      },
    })
  }

  const rest = frames.slice(reverseAt).map(progress)
  let peak = at
  let peakAt = -1
  for (let k = 0; k < rest.length && rest[k] >= at - RUN_ON_MARGIN / 2; k += 1) {
    if (rest[k] > peak) {
      peak = rest[k]
      peakAt = k
    }
  }
  const ranOn = peakAt >= 1 && (peak - at > RUN_ON_MARGIN || (peak >= 0.9 && at < 0.85))
  let held = 0
  for (let k = 0; k < rest.length && rest[k] >= at - RUN_ON_MARGIN / 2; k += 1) {
    held = rest[k] >= 0.98 ? held + 1 : held >= 2 ? held : 0
  }
  let returnJump: { k: number; span: number } | null = null
  if (ranOn && !jumped) {
    for (const s of [1, 2]) {
      for (let k = peakAt; k + s < rest.length && !returnJump; k += 1) {
        const a = frames[reverseAt + k]
        const b = frames[reverseAt + k + s]
        if (
          rest[k] - rest[k + s] >= RETURN_JUMP &&
          (geoStep(a, b) > MIN_JUMP_PX || Math.abs(a.opacity - b.opacity) > MIN_JUMP_OPACITY)
        ) {
          returnJump = { k, span: s }
        }
      }
      if (returnJump) break
    }
  }
  const waited = ranOn && held >= 2
  if (waited || returnJump || (final > 0.5 && at < 0.9)) {
    const measured: Record<string, number> = {
      progressBefore: +at.toFixed(2),
      progressPeak: +peak.toFixed(2),
      progressAtEnd: +final.toFixed(2),
    }
    if (ranOn && times && times[reverseAt + peakAt] !== undefined && times[reverseAt - 1] !== undefined) {
      measured.msToTurn = Math.round(times[reverseAt + peakAt] - times[reverseAt - 1])
    }
    findings.push({ code: 'interrupt-ignored', measured })
  }
  if (returnJump) {
    const { k, span: s } = returnJump
    const to = rest[k + s]
    findings.push({
      code: to <= 0.1 ? 'interrupt-snapped-to-start' : 'interrupt-jump',
      measured: { progressFrom: +rest[k].toFixed(2), progressTo: +to.toFixed(2), frames: s },
    })
  }
  return {
    status: findings.length ? 'failed' : 'passed',
    progressAtInterrupt: +at.toFixed(2),
    expectedStepPx: +expected.toFixed(2),
    findings,
  }
}

function installSampler(): void {
  const win = window as InterruptWindow
  win.__dpInt?.cleanup?.()

  const inputTypes = ['pointerdown', 'keydown'] as const
  const onInput = () => {
    state.input.push(performance.now())
  }
  const state: SamplerState = {
    frames: [],
    run: false,
    targets: [],
    anims: [],
    input: [],
    pre: new Set(document.getAnimations()),
    cleanup: () => {
      state.run = false
      for (const type of inputTypes) window.removeEventListener(type, onInput, { capture: true })
    },
  }
  for (const type of inputTypes) window.addEventListener(type, onInput, { capture: true })
  win.__dpInt = state

  const recordFrame = () => {
    state.frames.push({
      t: performance.now(),
      els: state.targets.map((rawEl, k) => {
        let el: Element = rawEl
        if (!el.isConnected && el.id) {
          const replacement = document.getElementById(el.id)
          if (replacement) {
            state.targets[k] = replacement
            el = replacement
          }
        }
        if (!el.isConnected) return null
        const cs = getComputedStyle(el)
        const b = el.getBoundingClientRect()
        let l = b.left
        let t = b.top
        let rr = b.right
        let bb = b.bottom
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const ps = getComputedStyle(p)
          if (ps.overflowX === 'visible' && ps.overflowY === 'visible' && ps.clipPath === 'none') continue
          const c = p.getBoundingClientRect()
          l = Math.max(l, c.left)
          t = Math.max(t, c.top)
          rr = Math.min(rr, c.right)
          bb = Math.min(bb, c.bottom)
        }
        if (rr - l < 0.5 || bb - t < 0.5) return null
        const m = /matrix(?:3d)?\(([^)]+)\)/.exec(cs.transform)
        const v = m ? m[1].split(',').map(Number) : null
        const rot = cs.rotate && cs.rotate !== 'none' ? Number.parseFloat(cs.rotate.split(' ').at(-1) ?? '0') || 0 : 0
        const angle = (v ? (Math.atan2(v[1], v[0]) * 180) / Math.PI : 0) + rot
        return {
          x: l,
          y: t,
          w: rr - l,
          h: bb - t,
          a: Math.abs(angle) > 0.01 ? angle : 0,
          opacity: Number(cs.opacity),
        }
      }),
    })
  }

  const startLoop = () => {
    state.run = true
    recordFrame()
    const tick = () => {
      if (!state.run) return
      recordFrame()
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }

  const detectFresh = (): AnimStartInfo => {
    const fresh = document.getAnimations().filter((a) => !state.pre.has(a) && a.effect && 'target' in a.effect)
    const targets: Element[] = []
    for (const anim of fresh) {
      const eff = anim.effect as KeyframeEffect
      if (eff.target && !targets.includes(eff.target)) targets.push(eff.target)
    }
    if (!state.targets.length && targets.length > 0) state.targets = targets.slice(0, 3)
    const end = Math.max(
      0,
      ...fresh.map((a) => {
        const timing = a.effect?.getComputedTiming()
        const rawEnd = timing?.endTime
        const rawDur = timing?.duration
        const endTime = typeof rawEnd === 'number' ? rawEnd : typeof rawDur === 'number' ? rawDur : 0
        return Number.isFinite(endTime) ? endTime : 0
      }),
    )
    state.anims = fresh
    const starts = fresh.map((a) => (typeof a.startTime === 'number' ? a.startTime : performance.now()))
    const begun = starts.length > 0 ? Math.min(...starts) : performance.now()
    return {
      count: state.targets.length,
      duration: end,
      keyframes: fresh.some((a) => a.constructor.name === 'CSSAnimation'),
      begun: Number.isFinite(begun) ? begun : performance.now(),
    }
  }

  win.__dpIntWait = (frac: number, dur: number) =>
    new Promise((done) => {
      const started = performance.now()
      const tick = () => {
        const cur = Math.max(0, ...state.anims.map((a) => Number(a.currentTime) || 0))
        const elapsed = performance.now() - started
        if (cur >= frac * dur || elapsed >= dur) done(performance.now())
        else requestAnimationFrame(tick)
      }
      tick()
    })

  win.__dpIntStartAndSample = (maxWaitMs: number) =>
    new Promise((done) => {
      const started = performance.now()
      let polls = 0
      const probe = () => {
        polls += 1
        const info = detectFresh()
        if (info.count > 0 && info.duration > 0) {
          startLoop()
          done(info)
          return
        }
        if (polls >= 2 && performance.now() - started >= maxWaitMs) {
          done(info)
          return
        }
        requestAnimationFrame(probe)
      }
      probe()
    })

  win.__dpIntStop = () => {
    state.cleanup()
    return state.frames
  }
}

function collectScopedCandidates({
  within,
  selector,
  maxTargets,
}: {
  within: string
  selector: string
  maxTargets: number
}): InterruptCandidate[] {
  const root = within ? document.querySelector(within) : document.body
  if (!root) return []
  for (const prev of document.querySelectorAll('[data-dp-int]')) prev.removeAttribute('data-dp-int')
  const matched = [...root.querySelectorAll(selector)]
  const out: InterruptCandidate[] = []
  const seen = new Set<Element>()
  let seq = 0
  const tagEl = (el: Element): string => {
    const existing = el.getAttribute('data-dp-int')
    if (existing) return existing
    const key = `int:${seq}`
    seq += 1
    el.setAttribute('data-dp-int', key)
    return key
  }

  for (const el of matched) {
    if (seen.has(el)) continue
    seen.add(el)
    if (el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true') continue
    const r = el.getBoundingClientRect()
    if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > window.innerHeight) continue
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue

    let reverseKey: string | null = null
    if (el.getAttribute('role') === 'tab') {
      // 已选中的标签再次点击不会切换；只挑未选中的标签，反向时点回当前选中的标签。
      if (el.getAttribute('aria-selected') === 'true') continue
      const tablist = el.closest('[role="tablist"]') ?? el.parentElement
      const activeTab = tablist?.querySelector('[role="tab"][aria-selected="true"]') ?? null
      if (activeTab && activeTab !== el) reverseKey = tagEl(activeTab)
    }

    const key = tagEl(el)
    const info: TradeControlInfo = {
      text: (el.textContent ?? '').trim(),
      ariaLabel: el.getAttribute('aria-label') ?? '',
      title: el.getAttribute('title') ?? '',
      testId: el.getAttribute('data-testid') ?? '',
      className: typeof el.className === 'string' ? el.className : '',
      id: el.id ?? '',
      tradeAction: el.getAttribute('data-trade-action') ?? '',
      estop: el.getAttribute('data-estop') ?? '',
    }
    const label = (info.ariaLabel || info.text || el.tagName).trim().slice(0, 48)
    out.push({ key, reverseKey, label, info })
    if (out.length >= maxTargets) break
  }
  return out
}

const pause = (page: Page, ms: number) => page.evaluate((t) => new Promise((done) => setTimeout(done, t)), ms)

async function clickTagged(page: Page, key: string, reverse: boolean): Promise<boolean> {
  const loc = page.locator(`[data-dp-int="${key}"]`).first()
  const box = await loc.boundingBox().catch(() => null)
  if (!box) return false
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  if (reverse) {
    const stillTop = await loc
      .evaluate(
        (el, pt) => {
          const hit = document.elementFromPoint(pt.x, pt.y)
          return hit !== null && (el.contains(hit) || hit.contains(el))
        },
        { x, y },
      )
      .catch(() => false)
    if (!stillTop) {
      await page.keyboard.press('Escape')
      return true
    }
  }
  await page.mouse.click(x, y)
  return true
}

function fillFrames(frames: TimedFrames[], i: number): FrameSample[] | null {
  const first = frames.find((fr) => fr.els[i] !== null)?.els[i]
  if (!first) return null
  let last: FrameSample = { ...first, opacity: 0 }
  return frames.map((fr) => {
    const cur = fr.els[i]
    if (cur) {
      last = cur
      return cur
    }
    last = { ...last, opacity: 0 }
    return last
  })
}

function halfwayFraction(run: {
  info: { duration: number; begun: number }
  frames: TimedFrames[]
  reverseT: number
}): number {
  const until = run.frames.filter((f) => f.t < run.reverseT)
  if (until.length < 3) return 0.5
  let best: { i: number; a: FrameSample; span: number } | null = null
  const count = until[0].els.length
  for (let i = 0; i < count; i += 1) {
    const a = until[0].els[i]
    const b = until.at(-1)?.els[i]
    if (a && b && (!best || travel(a, b) > best.span)) best = { i, a, span: travel(a, b) }
  }
  if (!best || best.span <= 1) return 0.5
  const hit = until.find((f) => {
    const cur = f.els[best.i]
    return cur !== null && travel(cur, best.a) >= best.span / 2
  })
  if (!hit) return 0.5
  const frac = (hit.t - run.info.begun) / Math.min(run.info.duration, MAX_MS)
  return Math.min(0.85, Math.max(0.15, frac))
}

async function runSinglePass(
  page: Page,
  cand: InterruptCandidate,
  interruptAt: number | null,
): Promise<{
  info: AnimStartInfo
  frames: TimedFrames[]
  reverseT: number
} | null> {
  await page.evaluate(installSampler)
  if (!(await clickTagged(page, cand.key, false))) {
    await page.evaluate(() => (window as InterruptWindow).__dpInt?.cleanup?.()).catch(() => {})
    return null
  }
  const info = await page.evaluate(
    (maxWaitMs) =>
      (window as InterruptWindow).__dpIntStartAndSample?.(maxWaitMs) ??
      Promise.resolve({
        count: 0,
        duration: 0,
        keyframes: false,
        begun: performance.now(),
      }),
    ANIM_START_WAIT_MS,
  )
  const reverseTarget = cand.reverseKey ?? cand.key
  if (!info.count || info.duration <= 0) {
    await page.evaluate(() => (window as InterruptWindow).__dpInt?.cleanup?.()).catch(() => {})
    await clickTagged(page, reverseTarget, cand.reverseKey === null)
    await pause(page, 20)
    return { info, frames: [], reverseT: 0 }
  }
  const duration = Math.min(info.duration, MAX_MS)
  let reverseT = 0
  if (interruptAt !== null) {
    const ready = await page.evaluate(
      ({ frac, dur }) => (window as InterruptWindow).__dpIntWait?.(frac, dur) ?? performance.now(),
      { frac: interruptAt, dur: duration },
    )
    await clickTagged(page, reverseTarget, cand.reverseKey === null)
    reverseT = await page.evaluate(
      (r) => (window as InterruptWindow).__dpInt?.input.find((t) => t >= r) ?? performance.now(),
      ready,
    )
    await pause(page, Math.round(duration * 1.5 + 140))
  } else {
    await pause(page, Math.round(duration + 140))
    reverseT = await page.evaluate(() => performance.now())
    await clickTagged(page, reverseTarget, cand.reverseKey === null)
    await pause(page, Math.round(duration + 180))
  }
  const frames = await page.evaluate(() => (window as InterruptWindow).__dpIntStop?.() ?? [])
  return { info, frames, reverseT }
}

const RULE_TEXT: Record<InterruptFindingItem['code'], string> = {
  'interrupt-snapped-to-end': '动画中途反向时瞬间跳到终点再回退（应改用可重定目标的 transition/spring）',
  'interrupt-snapped-to-start': '动画中途反向时瞬间跳回起点，未从当前进度平滑反向',
  'interrupt-jump': '动画中途反向出现明显跳变（步长超过阈值）',
  'interrupt-ignored': '动画进行中忽略了反向输入，继续跑到终点或未回退',
}

export async function runInterruptCheck(
  page: Page,
  options: { within?: string; selector?: string; maxTargets?: number; reset?: () => Promise<void> } = {},
): Promise<CheckSummary> {
  const within = options.within ?? '#pane'
  const selector = options.selector ?? SCOPED_TRIGGER_SELECTOR
  const maxTargets = options.maxTargets ?? DEFAULT_MAX_TARGETS

  const rawCandidates = await page.evaluate(collectScopedCandidates, { within, selector, maxTargets })
  const safeCandidates = rawCandidates.filter((cand) => !isUnsafeTradeControl(cand.info))
  const skippedUnsafe = rawCandidates.length - safeCandidates.length

  if (safeCandidates.length === 0) {
    return {
      check: 'interrupt',
      status: 'not-measured',
      checked: 0,
      failedCount: 0,
      notMeasuredCount: 1,
      findings: [
        {
          rule: 'interrupt-not-measured',
          what: '作用域内没有可安全测量的标签页/折叠区/浮层触发器（没测到，不算通过）',
          where: within,
          text:
            skippedUnsafe > 0
              ? `0 safe triggers (${skippedUnsafe} unsafe trade controls skipped)`
              : '0 scoped triggers',
        },
      ],
      note: `0 safe scoped triggers in ${within}`,
    }
  }

  let measured = 0
  let failedCount = 0
  const findings: SweepFinding[] = []
  const reasons: Record<string, number> = {}
  const noteReason = (code: string) => {
    reasons[code] = (reasons[code] ?? 0) + 1
  }

  for (const cand of safeCandidates) {
    if (options.reset) {
      await options.reset()
      await page.evaluate(collectScopedCandidates, { within, selector, maxTargets })
    }
    const full = await runSinglePass(page, cand, null)
    if (!full) {
      noteReason('click-failed')
      continue
    }
    if (!full.info.count || full.info.duration <= 0) {
      noteReason('no-animation')
      continue
    }
    if (full.frames.length < 3) {
      noteReason('too-few-frames')
      continue
    }
    const fullRevIdx = full.frames.findIndex((f) => f.t >= full.reverseT)
    if (fullRevIdx < 1) {
      noteReason('no-reverse-frame')
      continue
    }
    const fullEnd = fullRevIdx - 1

    if (options.reset) {
      await options.reset()
      await page.evaluate(collectScopedCandidates, { within, selector, maxTargets })
    }
    const cut = await runSinglePass(page, cand, halfwayFraction(full))
    if (!cut || cut.frames.length < 3) {
      noteReason('cut-too-few-frames')
      continue
    }
    const reverseAt = cut.frames.findIndex((f) => f.t >= cut.reverseT)
    const elCount = full.frames[0].els.length
    let needsRestore = false
    for (let i = 0; i < elCount; i += 1) {
      const fSeries = fillFrames(full.frames, i)
      const cSeries = fillFrames(cut.frames, i)
      if (!fSeries || !cSeries) {
        noteReason('empty-series')
        continue
      }
      const start = fSeries[0]
      const end = fSeries[fullEnd]
      const back = fSeries[fSeries.length - 1]
      const span = travel(start, end)
      const returned = travel(back, start)
      if (span > 1 && returned > span * 0.5) {
        noteReason('one-way')
        continue
      }
      const reference = full.frames.slice(0, fullEnd + 1).map((fr, k) => ({ t: fr.t - full.info.begun, s: fSeries[k] }))
      const exitSamples = full.frames
        .slice(fullEnd)
        .map((fr) => ({ t: fr.t - full.info.begun, s: fr.els[i] }))
        .filter((entry): entry is { t: number; s: FrameSample } => entry.s !== null)
      const analysis = analyzeInterrupt({
        start,
        end,
        frames: cSeries,
        reverseAt,
        times: cut.frames.map((fr) => fr.t - cut.info.begun),
        reference,
        exit: exitSamples.map((entry) => entry.s),
        exitTimes: exitSamples.map((entry) => entry.t),
      })
      if (analysis.status === 'static' || analysis.status === 'unmeasured') {
        noteReason(analysis.status)
        continue
      }
      measured += 1
      if (analysis.status === 'failed') {
        for (const item of analysis.findings) {
          if (item.code === 'interrupt-ignored') needsRestore = true
          failedCount += 1
          findings.push({
            rule: item.code,
            what: RULE_TEXT[item.code],
            where: `${within} ${cand.label}`,
            text: Object.entries(item.measured)
              .map(([k, v]) => `${k}=${v}`)
              .join(', '),
          })
        }
      }
    }
    if (needsRestore && !options.reset) {
      const reverseTarget = cand.reverseKey ?? cand.key
      await clickTagged(page, reverseTarget, cand.reverseKey === null)
      await pause(page, Math.round(Math.min(full.info.duration, MAX_MS) + 60))
    }
  }

  await page
    .evaluate(() => {
      for (const el of document.querySelectorAll('[data-dp-int]')) el.removeAttribute('data-dp-int')
      const win = window as InterruptWindow
      win.__dpInt?.cleanup?.()
      delete win.__dpInt
      delete win.__dpIntWait
      delete win.__dpIntStartAndSample
      delete win.__dpIntStop
    })
    .catch(() => {})

  if (measured === 0) {
    const detail = Object.entries(reasons)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ')
    const summaryText = detail
      ? `${safeCandidates.length} triggers probed, 0 reversible animations (${detail})`
      : `${safeCandidates.length} triggers probed, 0 reversible animations`
    return {
      check: 'interrupt',
      status: 'not-measured',
      checked: 0,
      failedCount: 0,
      notMeasuredCount: 1,
      findings: [
        {
          rule: 'interrupt-not-measured',
          what: '作用域内标签页/折叠区/浮层未触发可反向的定时动画（没测到，不算通过）',
          where: within,
          text: summaryText,
        },
      ],
      note: summaryText,
    }
  }

  return {
    check: 'interrupt',
    status: failedCount > 0 ? 'failed' : 'ok',
    checked: measured,
    failedCount,
    notMeasuredCount: 0,
    findings,
  }
}
