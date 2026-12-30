// SPDX-License-Identifier: AGPL-3.0-only
// 监管本机服务的子进程（决策记录 0020）：主进程只拉起和监管，服务跑在 Electron 的 utilityProcess 里。
// 做法照 OpenChart 的 platform/desktop/src/backend-process.ts（longsurf-ai/openchart，2026-10-16 读，只照思路自己写）：
// - 没就绪就报错：限时内没收到 ready、或者启动中就退出，杀掉子进程、等它走了再报错；
// - 意外退出：就绪之后自己退出了（不是我们请它退的）回调 onExit，由外壳提示重启；
// - 退出：先发 shutdown，限时内没走就强杀，等 exit 事件；
// - token 经子进程的私有消息通道交给它，不进命令行参数。
// 不碰 Electron：fork 由调用方注入（main.ts 里是 utilityProcess.fork），单测用假的子进程。

import { parseServiceMessage, type HostMessage, type InitMessage } from '@katanaview/service/protocol'

/** utilityProcess 子进程用到的那一小部分。 */
export type ServiceChild = {
  postMessage(message: HostMessage): void
  on(event: 'message', listener: (message: unknown) => void): unknown
  on(event: 'exit', listener: (code: number) => void): unknown
  kill(): boolean
}

export type ServiceHandle = {
  /** 服务监听的端口；启动失败（超时、提前退出、消息不对）时抛错，且那时子进程已经走了。 */
  readonly ready: Promise<number>
  /** 系统代理变了，告诉服务（#1609）；服务已经停了或在停就不发。 */
  setSystemProxy(url: string | null): void
  /** 先请它收尾，限时没走就强杀，等它真的退出。可以重复调用。启动到一半也能调用。 */
  stop(): Promise<void>
}

export const READY_TIMEOUT_MS = 15_000
export const KILL_AFTER_MS = 5_000

export function startService(input: {
  fork: () => ServiceChild
  init: InitMessage
  /** 就绪之后意外退出时调用（我们请它退的不算）。 */
  onExit: (code: number) => void
  /** 面板起的引擎跑起来、停下了。 */
  onEngine?: (running: boolean) => void
  readyTimeoutMs?: number
  killAfterMs?: number
}): ServiceHandle {
  const readyTimeoutMs = input.readyTimeoutMs ?? READY_TIMEOUT_MS
  const killAfterMs = input.killAfterMs ?? KILL_AFTER_MS
  const child = input.fork()

  // 先挂监听再发 init，快到的回复不会漏掉。
  let exitCode: number | null = null
  const exitWaiters = new Set<(code: number) => void>()
  child.on('exit', (code) => {
    exitCode = code
    for (const waiter of exitWaiters) waiter(code)
  })
  const exited = () =>
    new Promise<number>((resolve) => {
      if (exitCode !== null) resolve(exitCode)
      else exitWaiters.add(resolve)
    })

  let stopping: Promise<void> | undefined
  let deadline: ReturnType<typeof setTimeout> | undefined

  const message = new Promise<number>((resolve, reject) => {
    child.on('message', (data) => {
      const parsed = parseServiceMessage(data)
      // 就绪前收到认不得的，启动失败。
      if (!parsed) reject(new Error('本机服务发来认不得的消息'))
      else if (parsed.type === 'engine') input.onEngine?.(parsed.running)
      else resolve(parsed.port)
    })
  })

  const ready = (async () => {
    try {
      const port = await Promise.race([
        message,
        new Promise<never>((_resolve, reject) => {
          deadline = setTimeout(() => reject(new Error('本机服务没能在限定时间内启动')), readyTimeoutMs)
        }),
        exited().then((code) => {
          throw new Error(`本机服务启动时退出了（退出码 ${code}）`)
        }),
      ])
      void exited().then((code) => {
        if (!stopping) input.onExit(code)
      })
      return port
    } catch (error) {
      // 失败了也要等子进程真的走了再报错，不留下孤儿进程。
      child.kill()
      await exited()
      throw error
    } finally {
      clearTimeout(deadline)
    }
  })()
  // 没人等 ready 时它失败也不算没处理的拒绝（调用方 await ready 才会看到错）。
  ready.catch(() => {})

  child.postMessage(input.init)

  return {
    ready,
    setSystemProxy(url) {
      if (!stopping && exitCode === null) child.postMessage({ type: 'system-proxy', url })
    },
    stop() {
      return (stopping ??= (async () => {
        clearTimeout(deadline)
        if (exitCode !== null) return
        child.postMessage({ type: 'shutdown' })
        const kill = setTimeout(() => child.kill(), killAfterMs)
        try {
          await exited()
        } finally {
          clearTimeout(kill)
        }
      })())
    },
  }
}
