// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { INDEX_FRAME_LEN as INDEX_BYTES } from './dbn.ts'
import { createTradesStore } from './trades-store.ts'

// 逐笔文件的读写：盘一时读不出来和文件真坏了是两回事，前者一笔都不能删。

const BTC = 'BTC-USDT-SWAP'
const T0 = Date.UTC(2026, 8, 1)
let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'katana-trades-store-'))
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(dir, { recursive: true, force: true })
})

const store = () => createTradesStore({ dir, readOnly: () => false, now: () => T0 })

describe('盘一时读不出来', () => {
  it('第二帧的索引读一次报错：这次读不出来，完好的三帧一笔不删，下次照常', async () => {
    const first = store()
    for (const id of [1, 2, 3])
      await first.append({
        instrument: BTC,
        source: 'okx',
        decimals: 2,
        rows: [{ id, count: 1, time: T0 + id, price: 100, size: 1, side: 'buy' }],
      })
    const [run] = await first.runs(BTC)
    expect(run).toMatchObject({ firstId: 1, lastId: 3 })

    const probe = await open(join(dir, 'probe'), 'w')
    const proto = Object.getPrototypeOf(probe) as { read: (...args: unknown[]) => Promise<unknown> }
    await probe.close()
    const read = proto.read
    let indexReads = 0
    const spy = vi.spyOn(proto, 'read').mockImplementation(function (this: unknown, ...args: unknown[]) {
      // 每帧先读索引帧：同样长度的第二次就是第二帧的。
      if (args[2] === INDEX_BYTES && ++indexReads === 2)
        return Promise.reject(Object.assign(new Error('i/o error'), { code: 'EIO' }))
      return read.apply(this, args)
    })
    const again = store()
    await expect(again.runs(BTC)).rejects.toThrow('i/o error')
    spy.mockRestore()
    expect(await again.runs(BTC)).toMatchObject([{ firstId: 1, lastId: 3 }])
  })
})
