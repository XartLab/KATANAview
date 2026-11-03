// SPDX-License-Identifier: AGPL-3.0-only
import { log, type LogStore } from './log'
import { describeError, isWorkerError, whereOf, type WorkerName } from './worker-errors'

// 没人接住的异常：脚本抛出来的（error）和没人处理的 Promise 拒绝（unhandledrejection）。
// 照 ATAS X 8.0.14.602 的「全局异常处理」（#232 记录）：统一记下来，不让它悄悄消失。控制台里照样会有，浏览器自己打的。

// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 日志的文字不翻（#382：日志面板内容第一版不翻）
const uncaught = (message: string, where?: string) => `未捕获的异常：${message}${where ? `（${where}）` : ''}`
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 日志的文字不翻（同上）
const rejected = (message: string) => `未处理的 Promise 拒绝：${message}`
const details = (stack?: string) => (stack ? { stack } : undefined)

export function installGlobalLogging(target: Window = window, sink: LogStore = log): () => void {
  const onError = (event: ErrorEvent) => {
    const { message, stack } = describeError(event.error ?? event.message)
    sink.error('global', uncaught(message, whereOf(event)), details(stack))
  }
  const onRejection = (event: PromiseRejectionEvent) => {
    const { message, stack } = describeError(event.reason)
    sink.error('global', rejected(message), details(stack))
  }
  target.addEventListener('error', onError)
  target.addEventListener('unhandledrejection', onRejection)
  return () => {
    target.removeEventListener('error', onError)
    target.removeEventListener('unhandledrejection', onRejection)
  }
}

/**
 * 接一个 Worker（#748）：它发回的 worker-error（Worker 里装了 reportWorkerErrors）记进日志，来源是 worker.<名字>；
 * 再接 Worker 对象上的 error：脚本加载失败时 Worker 里的监听没机会跑，只有这里知道。
 */
export function attachWorkerLogging(worker: EventTarget, name: WorkerName, sink: LogStore = log): void {
  const source = `worker.${name}`
  worker.addEventListener('message', (event) => {
    const data: unknown = (event as MessageEvent<unknown>).data
    if (!isWorkerError(data)) return
    const message = data.kind === 'error' ? uncaught(data.message, data.where) : rejected(data.message)
    sink.error(source, message, details(data.stack))
  })
  worker.addEventListener('error', (event) => {
    // 取消掉：没取消的话浏览器把它当成页面这一层的未捕获异常再报一次（HTML 规范「runtime script errors」），installGlobalLogging 会再记一条「全局」。
    event.preventDefault()
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 日志的文字不翻（同上）
    sink.error(source, `Worker 出错：${(event as ErrorEvent).message || '脚本没加载起来'}`)
  })
}
