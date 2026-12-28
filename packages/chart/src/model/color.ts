// SPDX-License-Identifier: AGPL-3.0-only

// CSS 颜色统一在这里拆成通道：hex 与 rgb() / rgba()（逗号或空格分隔、百分比、带透明度）直接读，别的写法（颜色名、hsl、
// oklch）交给画布归一化。要按通道算、要换透明度的地方都走这里，不各自按逗号拆。

/** r、g、b 是 0–255，a 是 0–1。 */
export type Rgba = [number, number, number, number]

function parse(text: string): Rgba | null {
  if (text.toLowerCase() === 'transparent') return [0, 0, 0, 0]
  const hex = text.match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i)?.[1]
  if (hex) {
    const full = hex.length <= 4 ? hex.replace(/./g, '$&$&') : hex
    const [r, g, b, a = 255] = full.match(/../g)!.map((pair) => parseInt(pair, 16))
    return [r!, g!, b!, a / 255]
  }
  const parts = text
    .match(/^rgba?\(([^)]*)\)$/i)?.[1]
    ?.trim()
    .split(/[\s,/]+/)
  if (!parts || parts.length < 3 || parts.length > 4) return null
  const [r, g, b, a] = parts.map((part, i) =>
    part.endsWith('%') ? (Number(part.slice(0, -1)) / 100) * (i < 3 ? 255 : 1) : Number(part),
  )
  const channels = [r!, g!, b!, a ?? 1]
  if (!channels.every(Number.isFinite)) return null
  // 超范围的按浏览器实画那样夹回来。
  const byte = (value: number) => Math.round(Math.min(255, Math.max(0, value)))
  return [byte(r!), byte(g!), byte(b!), Math.min(1, Math.max(0, a ?? 1))]
}

/** 只用到这几样。model 层也在没有 DOM 类型的工程里编译（服务端跑指标），所以自己写一份类型、从 globalThis 取。 */
type Probe = {
  fillStyle: unknown
  clearRect(x: number, y: number, w: number, h: number): void
  fillRect(x: number, y: number, w: number, h: number): void
  getImageData(x: number, y: number, w: number, h: number): { data: ArrayLike<number> }
}
type ProbeCanvas = new (w: number, h: number) => { getContext(type: '2d', options: object): Probe | null }

let probe: Probe | null = null

/** 用画布归一化：认不出的、没有画布的环境是 null。 */
function fromCanvas(color: string): Rgba | null {
  const Canvas = (globalThis as { OffscreenCanvas?: ProbeCanvas }).OffscreenCanvas
  if (!Canvas) return null
  probe ??= new Canvas(1, 1).getContext('2d', { willReadFrequently: true })
  if (!probe) return null
  // 画布对认不出的颜色保持上一个 fillStyle：从两个起点各设一次，结果不同就是没认出来。
  const read = (start: string) => {
    probe!.fillStyle = start
    probe!.fillStyle = color
    return String(probe!.fillStyle)
  }
  const normalized = read('#000000')
  if (normalized !== read('#ffffff')) return null
  const channels = parse(normalized)
  if (channels) return channels
  // oklch 这类原样读回来的：画一个像素取通道。
  probe.clearRect(0, 0, 1, 1)
  probe.fillRect(0, 0, 1, 1)
  const [r, g, b, a] = Array.from(probe.getImageData(0, 0, 1, 1).data)
  return [r!, g!, b!, a! / 255]
}

const resolved = new Map<string, Rgba | null>()

/** 任意写法的 CSS 颜色拆成通道；认不出的是 null。 */
export function rgbaOf(color: string): Rgba | null {
  let value = resolved.get(color)
  if (value === undefined) {
    value = parse(color.trim()) ?? fromCanvas(color)
    resolved.set(color, value)
  }
  return value
}

/** 把颜色的透明度换成 alpha；transparent 和认不出的原样返回。 */
export function withAlpha(color: string, alpha: number): string {
  const channels = color.trim().toLowerCase() === 'transparent' ? null : rgbaOf(color)
  return channels ? `rgba(${channels[0]},${channels[1]},${channels[2]},${alpha})` : color
}
