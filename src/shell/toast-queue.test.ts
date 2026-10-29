// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { resumeAfterPause, toastsToClose, type QueuedToast } from './toast-queue'

const SECOND = 1000
const T0 = 1_700_000_000_000

/** 从 T0 起每隔 gap 毫秒弹一条，编号 1、2、3……；收起的从队列里拿掉（跟 AlertToasts 一样）。 */
function fire(count: number, limits: { max: number; durationMs: number }, gap = 0, sticky = false) {
  let queue: QueuedToast[] = []
  for (let n = 1; n <= count; n++) {
    const now = T0 + (n - 1) * gap
    queue = [...queue, { id: String(n), shownAt: now, sticky }]
    const closed = new Set(toastsToClose(queue, now, limits))
    queue = queue.filter((toast) => !closed.has(toast.id))
  }
  return queue
}

describe('弹出提示的去留', () => {
  it('最多 3 条时连发 5 条，只留最新 3 条（最旧的先收起）', () => {
    expect(fire(5, { max: 3, durationMs: 10 * SECOND }).map((toast) => toast.id)).toEqual(['3', '4', '5'])
  })

  it('一次多出几条时从最旧的收', () => {
    const queue = [1, 2, 3, 4, 5].map((n) => ({ id: String(n), shownAt: T0, sticky: false }))
    expect(toastsToClose(queue, T0, { max: 2, durationMs: 10 * SECOND })).toEqual(['1', '2', '3'])
  })

  it('时长 5 秒：第 4 秒还在，第 6 秒收起', () => {
    const queue = [{ id: 'a', shownAt: T0, sticky: false }]
    const limits = { max: 3, durationMs: 5 * SECOND }
    expect(toastsToClose(queue, T0 + 4 * SECOND, limits)).toEqual([])
    expect(toastsToClose(queue, T0 + 6 * SECOND, limits)).toEqual(['a'])
  })

  it('一直留着的不按时长收，超出条数照样收', () => {
    const limits = { max: 2, durationMs: 5 * SECOND }
    const queue = fire(3, limits, SECOND, true)
    expect(queue.map((toast) => toast.id)).toEqual(['2', '3'])
    expect(toastsToClose(queue, T0 + 60 * SECOND, limits)).toEqual([])
  })

  it('先按时长收掉到时的，剩下的不超条数就不再多收', () => {
    const queue = [
      { id: 'old', shownAt: T0, sticky: false },
      { id: 'mid', shownAt: T0 + 4 * SECOND, sticky: false },
      { id: 'new', shownAt: T0 + 5 * SECOND, sticky: false },
    ]
    expect(toastsToClose(queue, T0 + 6 * SECOND, { max: 2, durationMs: 5 * SECOND })).toEqual(['old'])
  })

  it('5 秒的提示第 3 秒暂停到第 10 秒：续上剩下的 2 秒，第 11 秒还在，第 12 秒收起', () => {
    const limits = { max: 3, durationMs: 5 * SECOND }
    const queue = resumeAfterPause([{ id: 'a', shownAt: T0, sticky: false }], T0 + 3 * SECOND, T0 + 10 * SECOND)
    expect(toastsToClose(queue, T0 + 11 * SECOND, limits)).toEqual([])
    expect(toastsToClose(queue, T0 + 12 * SECOND, limits)).toEqual(['a'])
  })

  it('暂停中弹出的提示，暂停结束后从头算满时长', () => {
    const queue = resumeAfterPause([{ id: 'a', shownAt: T0 + 5 * SECOND, sticky: false }], T0, T0 + 10 * SECOND)
    expect(queue).toEqual([{ id: 'a', shownAt: T0 + 10 * SECOND, sticky: false }])
  })

  it('暂停时不按时长收，超出条数照样收', () => {
    const queue = [1, 2, 3].map((n) => ({ id: String(n), shownAt: T0, sticky: false }))
    expect(toastsToClose(queue, T0 + 60 * SECOND, { max: 2, durationMs: Infinity })).toEqual(['1'])
  })
})
