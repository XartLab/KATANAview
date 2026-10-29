// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { attachWorkerLogging } from './global'
import { createLog } from './log'
import { reportWorkerErrors, type WorkerErrorMessage } from './worker-errors'

const entries = (log: ReturnType<typeof createLog>) =>
  log.entries().map((entry) => [entry.level, entry.source, entry.message, entry.data])

describe('Worker 里的异常（#748）', () => {
  it('主线程：worker-error 消息与 Worker 对象上的 error 各记一条错误，来源是 Worker 名；别的消息不记', () => {
    const worker = new EventTarget()
    const log = createLog()
    attachWorkerLogging(worker, 'paint', log)
    worker.dispatchEvent(new MessageEvent('message', { data: { type: 'status', id: 1, status: {} } }))
    const message: WorkerErrorMessage = {
      type: 'worker-error',
      worker: 'paint',
      kind: 'error',
      message: '炸了',
      stack: 's',
    }
    worker.dispatchEvent(new MessageEvent('message', { data: message }))
    const failed = Object.assign(new Event('error', { cancelable: true }), { message: '加载失败' })
    worker.dispatchEvent(failed)
    // 取消了，不会再冒成页面这一层的「全局」异常。
    expect(failed.defaultPrevented).toBe(true)
    expect(entries(log)).toEqual([
      ['error', 'worker.paint', '未捕获的异常：炸了', { stack: 's' }],
      ['error', 'worker.paint', 'Worker 出错：加载失败', undefined],
    ])
  })

  it('Worker 里：没接住的 error 与 unhandledrejection 发回 worker-error，error 取消掉免得主线程再记一遍', () => {
    const scope = Object.assign(new EventTarget(), { postMessage: vi.fn() })
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    reportWorkerErrors('flow', scope as never)
    const failure = new Error('坏了')
    const error = Object.assign(new Event('error', { cancelable: true }), {
      error: failure,
      message: '坏了',
      filename: 'w.js',
      lineno: 3,
    })
    scope.dispatchEvent(error)
    scope.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: '没人接' }))
    expect(error.defaultPrevented).toBe(true)
    expect(scope.postMessage.mock.calls.map(([posted]) => posted)).toEqual([
      { type: 'worker-error', worker: 'flow', kind: 'error', message: '坏了', stack: failure.stack, where: 'w.js:3' },
      { type: 'worker-error', worker: 'flow', kind: 'rejection', message: '没人接' },
    ])
    quiet.mockRestore()
  })

  it('两头接起来：Worker 里抛的错进主线程的日志', () => {
    const toMain = new EventTarget()
    const scope = Object.assign(new EventTarget(), {
      postMessage: (data: unknown) => toMain.dispatchEvent(new MessageEvent('message', { data })),
    })
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    reportWorkerErrors('script', scope as never)
    const log = createLog()
    attachWorkerLogging(toMain, 'script', log)
    scope.dispatchEvent(Object.assign(new Event('error', { cancelable: true }), { message: '脚本错' }))
    scope.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new Error('拒绝了') }))
    expect(entries(log).map(([level, source, message]) => [level, source, message])).toEqual([
      ['error', 'worker.script', '未捕获的异常：脚本错'],
      ['error', 'worker.script', '未处理的 Promise 拒绝：拒绝了'],
    ])
    quiet.mockRestore()
  })
})
