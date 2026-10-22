// SPDX-License-Identifier: AGPL-3.0-only
import { log, type LogStore } from './log'

// 没人接住的异常：脚本抛出来的（error）和没人处理的 Promise 拒绝（unhandledrejection）。
// 照 ATAS X 8.0.14.602 的「全局异常处理」（#232 记录）：统一记下来，不让它悄悄消失。控制台里照样会有，浏览器自己打的。

const text = (value: unknown): string => {
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

const describe = (reason: unknown): { message: string; stack?: string } =>
  reason instanceof Error
    ? { message: reason.message || reason.name, stack: reason.stack }
    : { message: typeof reason === 'string' ? reason : text(reason) }

export function installGlobalLogging(target: Window = window, sink: LogStore = log): () => void {
  const onError = (event: ErrorEvent) => {
    const { message, stack } = describe(event.error ?? event.message)
    const where = event.filename ? `（${event.filename}:${event.lineno}）` : ''
    sink.error('global', `未捕获的异常：${message}${where}`, stack ? { stack } : undefined)
  }
  const onRejection = (event: PromiseRejectionEvent) => {
    const { message, stack } = describe(event.reason)
    sink.error('global', `未处理的 Promise 拒绝：${message}`, stack ? { stack } : undefined)
  }
  target.addEventListener('error', onError)
  target.addEventListener('unhandledrejection', onRejection)
  return () => {
    target.removeEventListener('error', onError)
    target.removeEventListener('unhandledrejection', onRejection)
  }
}
