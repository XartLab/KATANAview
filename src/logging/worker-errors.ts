// SPDX-License-Identifier: AGPL-3.0-only

// Worker 里没人接住的异常（#748）：Worker 入口装上 reportWorkerErrors，把消息与 stack 用固定的 worker-error 消息发回主线程，
// 主线程用 logging/global.ts 的 attachWorkerLogging 记进日志。照 ATAS X 8.0.14.602 的「全局异常处理」（[CL-X]）：
// 画图、订单流、脚本 Worker 里的错也统一记下来，不只留在控制台。这个文件 Worker 里也引：不引日志的存放处。

export type WorkerName = 'paint' | 'flow' | 'script' | 'pine'

/** Worker 发回主线程的异常：error 是没接住的异常，rejection 是没人处理的 Promise 拒绝；日志里那一行由主线程写（logging/global.ts）。 */
export type WorkerErrorMessage = {
  type: 'worker-error'
  worker: WorkerName
  kind: 'error' | 'rejection'
  message: string
  stack?: string
  /** 出错的位置（文件:行），浏览器给了才有。 */
  where?: string
}

export const isWorkerError = (data: unknown): data is WorkerErrorMessage =>
  typeof data === 'object' && data !== null && (data as { type?: unknown }).type === 'worker-error'

const text = (value: unknown): string => {
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

export const describeError = (reason: unknown): { message: string; stack?: string } =>
  reason instanceof Error
    ? { message: reason.message || reason.name, stack: reason.stack }
    : { message: typeof reason === 'string' ? reason : text(reason) }

/** 出错的位置（文件:行）；浏览器没给就是 undefined。 */
export const whereOf = (event: ErrorEvent): string | undefined =>
  event.filename ? `${event.filename}:${event.lineno}` : undefined

type ErrorScope = {
  addEventListener(type: 'error', listener: (event: ErrorEvent) => void): void
  addEventListener(type: 'unhandledrejection', listener: (event: PromiseRejectionEvent) => void): void
  postMessage(message: WorkerErrorMessage): void
}

/** 在 Worker 入口调一次。 */
export function reportWorkerErrors(worker: WorkerName, scope = self as unknown as ErrorScope): void {
  const post = (kind: WorkerErrorMessage['kind'], reason: unknown, where?: string) => {
    const { message, stack } = describeError(reason)
    scope.postMessage({
      type: 'worker-error',
      worker,
      kind,
      message,
      ...(stack ? { stack } : {}),
      ...(where ? { where } : {}),
    })
  }
  scope.addEventListener('error', (event) => {
    // 取消掉：不然这个错还会冒到主线程的 Worker 对象上（只剩消息、没有 stack），日志里记两遍。控制台里照样打出来。
    event.preventDefault()
    console.error(event.error ?? event.message)
    post('error', event.error ?? event.message, whereOf(event))
  })
  scope.addEventListener('unhandledrejection', (event) => post('rejection', event.reason))
}
