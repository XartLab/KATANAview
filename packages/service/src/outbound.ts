// SPDX-License-Identifier: AGPL-3.0-only
// 一条连接的出站队列（背压，#324）。通道多路复用时，一条通道的大块历史不能把别的通道挡在后面：
// 帧按通道分开排队，通道之间一条发一帧轮流发（照 OpenChart 的 HoseWriter 思路，2026-10-16 读，自己写）；
// 浏览器那一头读得慢时 ws 的 bufferedAmount 涨上去，涨过发送窗口就暂停，等它降下来再发；队列总量超过硬上限就让调用方关连接（1013）。
// 不碰 ws 本身：只要一个能 send、有 bufferedAmount 的对象，单测里用假的。

export type Sink = {
  send(text: string, callback: (error?: Error) => void): void
  /** 已交给 ws 但还没写进内核的字节数。 */
  readonly bufferedAmount: number
}

export type WriterOptions = {
  /** bufferedAmount 超过这个就暂停发，等下一轮；默认 256 KiB。 */
  sendWindow: number
  /** 排队的加上 bufferedAmount 超过这个算「堵了」（调用方据此合并或结束订阅）；默认 4 MiB。 */
  congestedBytes: number
  /** 排队的加上 bufferedAmount 超过这个就是读者彻底跟不上，关连接；默认 16 MiB。 */
  hardLimitBytes: number
  /** 暂停以后多久再看一眼，毫秒；默认 2。 */
  pollMs: number
}

export const DEFAULT_WRITER: WriterOptions = {
  sendWindow: 256 * 1024,
  congestedBytes: 4 * 1024 * 1024,
  hardLimitBytes: 16 * 1024 * 1024,
  pollMs: 2,
}

export type Writer = {
  /** 排一帧；channel 是它属于哪条通道（连接级的帧不写，优先发）。 */
  push(text: string, channel?: string): void
  /** 堵了没有。 */
  congested(): boolean
  /** 排队的字节数（不含 ws 里的）。 */
  queued(): number
  /** 队列松下来（降到堵的一半以下）时调用，每次从堵到松只调一次。 */
  onRelief(callback: () => void): void
  /** 超过硬上限时调用一次。 */
  onOverflow(callback: () => void): void
  /** 排队的和在途的都写完了。 */
  settled(): Promise<void>
  /** 不再发，丢掉排队的。 */
  close(): void
}

export function createWriter(sink: Sink, partial: Partial<WriterOptions> = {}): Writer {
  const options: WriterOptions = { ...DEFAULT_WRITER, ...partial }
  const control: string[] = []
  const channels = new Map<string, string[]>()
  /** 有帧在排的通道，按轮到的先后。 */
  const rotation: string[] = []
  let bytes = 0
  let inFlight = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false
  let wasCongested = false
  let overflowed = false
  let relief: (() => void) | undefined
  let overflow: (() => void) | undefined
  let waiting: (() => void)[] = []

  const total = () => bytes + sink.bufferedAmount
  const congested = () => total() >= options.congestedBytes

  const next = (): string | undefined => {
    const urgent = control.shift()
    if (urgent !== undefined) return urgent
    const id = rotation.shift()
    if (id === undefined) return undefined
    const queue = channels.get(id)!
    const text = queue.shift()!
    if (queue.length > 0) rotation.push(id)
    else channels.delete(id)
    return text
  }

  const settle = () => {
    if (control.length > 0 || rotation.length > 0 || inFlight > 0) return
    const done = waiting
    waiting = []
    for (const resolve of done) resolve()
  }

  const checkRelief = () => {
    if (wasCongested && total() < options.congestedBytes / 2) {
      wasCongested = false
      relief?.()
    }
  }

  const pump = () => {
    timer = undefined
    if (closed) return
    while (sink.bufferedAmount < options.sendWindow) {
      const text = next()
      if (text === undefined) break
      bytes -= text.length
      inFlight += 1
      sink.send(text, () => {
        inFlight -= 1
        checkRelief()
        settle()
      })
    }
    checkRelief()
    if (control.length > 0 || rotation.length > 0) timer = setTimeout(pump, options.pollMs)
    else settle()
  }

  return {
    push(text, channel) {
      if (closed) return
      bytes += text.length
      if (channel === undefined) control.push(text)
      else {
        const queue = channels.get(channel)
        if (queue) queue.push(text)
        else {
          channels.set(channel, [text])
          rotation.push(channel)
        }
      }
      if (congested()) wasCongested = true
      if (!overflowed && total() >= options.hardLimitBytes) {
        overflowed = true
        overflow?.()
        return
      }
      if (timer === undefined) pump()
    },
    congested,
    queued: () => bytes,
    onRelief: (callback) => void (relief = callback),
    onOverflow: (callback) => void (overflow = callback),
    settled: () =>
      control.length === 0 && rotation.length === 0 && inFlight === 0
        ? Promise.resolve()
        : new Promise<void>((resolve) => waiting.push(resolve)),
    close() {
      closed = true
      clearTimeout(timer)
      control.length = 0
      channels.clear()
      rotation.length = 0
      bytes = 0
      const done = waiting
      waiting = []
      for (const resolve of done) resolve()
    },
  }
}
