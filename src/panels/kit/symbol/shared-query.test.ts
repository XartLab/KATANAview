// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createSharedQuery } from './shared-query'

// 数据集取数在面板之间共用（#2168 审查：自选与每个品种详情各取一次五千多行的全市场快照）。

describe('共用的数据集取数', () => {
  it('同一个键在 maxAge 以内只发一次请求，大家拿同一份结果；换了键另取', async () => {
    let at = 0
    let runs = 0
    const shared = createSharedQuery<number>(() => at)
    const run = () => Promise.resolve(++runs)
    const a = shared('cn.snapshot|service:ashare', 60_000, run)
    const b = shared('cn.snapshot|service:ashare', 60_000, run)
    expect(await a).toBe(1)
    expect(await b).toBe(1)
    at = 59_999
    expect(await shared('cn.snapshot|service:ashare', 60_000, run)).toBe(1)
    expect(await shared('cn.snapshot|service:other', 60_000, run)).toBe(2)
    expect(runs).toBe(2)
  })
  it('过了 maxAge 重新取', async () => {
    let at = 0
    let runs = 0
    const shared = createSharedQuery<number>(() => at)
    const run = () => Promise.resolve(++runs)
    await shared('k', 60_000, run)
    at = 60_000
    expect(await shared('k', 60_000, run)).toBe(2)
  })
  it('请求还在路上时 maxAge 是 0 也共用', async () => {
    let runs = 0
    let finish: (value: number) => void = () => {}
    const shared = createSharedQuery<number>(() => 0)
    const run = () => {
      runs += 1
      return new Promise<number>((resolve) => {
        finish = resolve
      })
    }
    const a = shared('k', 0, run)
    const b = shared('k', 0, run)
    finish(7)
    expect([await a, await b]).toEqual([7, 7])
    expect(runs).toBe(1)
    expect(await shared('k', 0, () => Promise.resolve(8))).toBe(8)
  })
  it('失败的不留，下一个要的人重新取', async () => {
    const shared = createSharedQuery<number>(() => 0)
    await expect(shared('k', 60_000, () => Promise.reject(new Error('断了')))).rejects.toThrow('断了')
    expect(await shared('k', 60_000, () => Promise.resolve(3))).toBe(3)
  })
})
