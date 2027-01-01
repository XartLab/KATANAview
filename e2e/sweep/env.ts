// SPDX-License-Identifier: AGPL-3.0-only
// 换环境再看一遍：换主题后字看不看得清，数据来得慢时有没有在等的样子、来了收不收得住，断线再连后回不回得来。
import type { Page, WebSocketRoute } from '@playwright/test'
import { measure, type Finding } from './measure'
import type { OwnerWindow } from './owner'

export type EnvResult = { findings: Finding[]; checked: number }

/** 低于这个值，多大的字都不合格：WCAG 2.1 的 1.4.3 给大字的下限是 3:1（正文的 4.5:1 由 axe 在默认主题下查）。 */
const MIN_CONTRAST = 3
/** 每帧数据晚到多久（毫秒）。比加载件改说「仍在加载」的 2 秒长，比判超时的 10 秒短（src/ui/Loading.tsx）。 */
export const SLOW_MS = 3000

/** 在页面里跑：量每段字跟它底下真正画着的颜色的对比度。颜色让浏览器自己解析，底色按叠放顺序从下往上合。 */
export function contrast(min: number): EnvResult {
  type Color = [number, number, number, number]
  const pane = document.querySelector('#pane')!
  const ctx = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!
  const cache = new Map<string, Color>()
  const parse = (raw: string): Color => {
    const old = cache.get(raw)
    if (old) return old
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = raw
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
    const color: Color = [r, g, b, a / 255]
    cache.set(raw, color)
    return color
  }
  const opacity = (el: Element) => {
    let all = 1
    for (let at: Element | null = el; at; at = at.parentElement) all *= Number(getComputedStyle(at).opacity)
    return all
  }
  const over = (top: Color, alpha: number, base: Color): Color => {
    const a = top[3] * alpha
    return [0, 1, 2].map((i) => top[i] * a + base[i] * (1 - a)).concat(1) as Color
  }
  const light = (c: Color) => {
    const [r, g, b] = c.slice(0, 3).map((v) => {
      const s = v / 255
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  // 垫在字下面的色块常常不接鼠标，不打开就不在叠放列表里。
  const hit = document.createElement('style')
  hit.textContent = '*{pointer-events:auto!important}'
  document.head.append(hit)
  const findings: Finding[] = []
  const seen = new Set<string>()
  let checked = 0
  const box = pane.getBoundingClientRect()
  const walker = document.createTreeWalker(pane, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent!.trim()
    const el = node.parentElement!
    // canvas 里的字是给不支持画布的浏览器看的，不会画出来；停用的控件不要求对比度（WCAG 1.4.3 的例外）。
    if (!text || el.closest('canvas, script, style, [disabled], [aria-disabled=true], [inert]')) continue
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    const r = range.getClientRects()[0]
    if (!r || r.width < 2 || r.height < 2) continue
    const x = r.left + r.width / 2
    const y = r.top + r.height / 2
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) continue
    const stack = document.elementsFromPoint(x, y)
    const at = stack.indexOf(el)
    // 字的中心点上没有它自己（被裁掉），或者上面盖着不透明的东西：眼下看不见，不量。
    if (
      at < 0 ||
      stack.slice(0, at).some((e) => !el.contains(e) && parse(getComputedStyle(e).backgroundColor)[3] > 0.5)
    )
      continue
    const layers: [Color, number][] = []
    let unknown = false
    for (const under of stack.slice(at)) {
      const style = getComputedStyle(under)
      const shape = under instanceof SVGGeometryElement
      // 渐变、图片、画布、伪元素垫的底量不出是什么颜色。
      const pseudo = ['::before', '::after'].some((p) => {
        const s = getComputedStyle(under, p)
        return s.content !== 'none' && s.position === 'absolute' && parse(s.backgroundColor)[3] > 0
      })
      if (style.backgroundImage !== 'none' || under instanceof HTMLCanvasElement || pseudo) {
        unknown = true
        break
      }
      const color = parse(shape ? (style.fill === 'none' ? 'transparent' : style.fill) : style.backgroundColor)
      if (!color[3]) continue
      const alpha = opacity(under)
      layers.push([color, alpha])
      if (color[3] * alpha > 0.99) break
    }
    if (unknown) continue
    const base = layers
      .reverse()
      .reduce<Color>((under, [color, alpha]) => over(color, alpha, under), [255, 255, 255, 1])
    const style = getComputedStyle(el)
    const ink = over(parse(el instanceof SVGElement ? style.fill : style.color), opacity(el), base)
    const [a, b] = [light(ink), light(base)]
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    checked++
    if (ratio >= min) continue
    const where = `${el.tagName.toLowerCase()}${[...el.classList]
      .slice(0, 2)
      .map((c) => `.${c}`)
      .join('')}`
    if (seen.has(where)) continue
    seen.add(where)
    const owner = (window as unknown as OwnerWindow).sweepOwner(el)
    findings.push({
      rule: 'theme-contrast',
      what: `对比度只有 ${ratio.toFixed(1)}:1`,
      where,
      text: text.slice(0, 40),
      owner,
    })
  }
  hit.remove()
  return { findings, checked }
}

/** 换到别的主题各量一遍再换回来。 */
export async function runThemes(page: Page, themes: readonly string[]): Promise<EnvResult> {
  const all: EnvResult = { findings: [], checked: 0 }
  const before = await page.evaluate(() => document.documentElement.dataset.theme)
  for (const theme of themes) {
    await page.evaluate((name) => void (document.documentElement.dataset.theme = name), theme)
    // 换色有过渡动画，走完再量。
    await page.evaluate(async () => {
      // 一直在转的动画没有走完的时候，不等它。
      const ends = document.getAnimations().filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime))
      await Promise.all(ends.map((a) => a.finished.catch(() => {})))
    })
    const { findings, checked } = await page.evaluate(contrast, MIN_CONTRAST)
    all.checked += checked
    all.findings.push(...findings.map((f) => ({ ...f, what: `${theme} 主题下${f.what}` })))
  }
  await page.evaluate((name) => void (document.documentElement.dataset.theme = name), before)
  return all
}

/** 慢网与断线之后只看这几条：别的毛病正常打开时已经量过。 */
const AFTER = new Set(['bad-value', 'stuck-loading', 'blank'])
const after = async (page: Page) => (await page.evaluate(measure)).filter((f) => AFTER.has(f.rule))

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** 页面跟本机服务的连接都从这里过。delay 是每帧数据晚到多久：各帧从到的那一刻起各算各的，先后不变，不会越排越久。 */
export async function wire(page: Page, delay = 0) {
  const live = new Set<WebSocketRoute>()
  const state = { opened: 0, delayed: 0 }
  await page.routeWebSocket(/./, (socket) => {
    const server = socket.connectToServer()
    state.opened++
    live.add(socket)
    // 一条队列按到的先后放行。每帧各开一个定时器不行：到点的先后不保证，帧一乱，界面收到的就是拼坏的数据。
    const queue: { message: string | Buffer; due: number }[] = []
    let timer: ReturnType<typeof setTimeout> | undefined
    const pump = () => {
      timer = undefined
      while (queue.length && queue[0].due <= Date.now()) {
        const { message } = queue.shift()!
        if (live.has(socket)) socket.send(message)
      }
      if (queue.length) timer = setTimeout(pump, queue[0].due - Date.now())
    }
    server.onMessage((message) => {
      const late = delay > 0 && typeof message === 'string' && /"type":\s*"data"/.test(message)
      if (late) state.delayed++
      queue.push({ message, due: Date.now() + (late ? delay : 0) })
      if (!timer) pump()
    })
    socket.onClose(() => {
      live.delete(socket)
      void server.close()
    })
  })
  /** 像服务那头突然没了一样断开。 */
  const drop = async () => {
    const all = [...live]
    live.clear()
    await Promise.all(all.map((socket) => socket.close({ code: 1012 })))
    return all.length
  }
  return { state, drop }
}

/** 每帧数据晚 3 秒：等的时候不能一片空白，数据到齐后不能还在转。checked 是晚到的帧数。 */
export async function runSlow(page: Page, open: () => Promise<void>): Promise<EnvResult> {
  const { state } = await wire(page, SLOW_MS)
  await open()
  // 加载件半秒后才出来，数据 3 秒后才到：这时该看得到在等的样子。
  await wait(1500)
  const findings = (await after(page))
    .filter((f) => f.rule === 'blank')
    .map((f) => ({ ...f, what: '数据还没到时一片空白，看不出在等' }))
  // 一步接一步要数据的面板每步都晚 3 秒，给到两次超时那么久（加载件 10 秒判超时）。
  const end = Date.now() + 20_000
  let left = await after(page)
  while (left.some((f) => f.rule === 'stuck-loading') && Date.now() < end) {
    await wait(500)
    left = await after(page)
  }
  return { findings: [...findings, ...left], checked: state.delayed }
}

/** 断线再连：自己连回来以后不能还在转、变成空的或露出坏值。没连回来 checked 是 0。 */
export async function runReconnect(page: Page, open: () => Promise<void>): Promise<EnvResult> {
  const { state, drop } = await wire(page)
  await open()
  await wait(2500)
  if (!(await drop())) return { findings: [], checked: 0 }
  const before = state.opened
  // 界面半秒后开始重连（service-link.ts 的 DEFAULT_BACKOFF），连上再给 6 秒，跟正常打开等的一样久。
  for (let i = 0; i < 20 && state.opened === before; i++) await wait(500)
  if (state.opened === before) return { findings: [], checked: 0 }
  await wait(6000)
  return { findings: await after(page), checked: state.opened - before }
}
