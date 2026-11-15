// SPDX-License-Identifier: AGPL-3.0-only
import { access, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createDerivativesStore, fromRow, MAX_ROWS, mergeRows, toRow } from './derivatives-store.ts'

let dir = ''
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = ''
})

describe('衍生品存档', () => {
  it('并入：同一时刻以新的为准、升序；超过上限丢最老的', () => {
    const merged = mergeRows(
      [
        { time: 2, rate: 1 },
        { time: 1, rate: 1 },
      ],
      [
        { time: 2, rate: 9 },
        { time: 3, rate: 3 },
      ],
    )
    expect(merged).toEqual([
      { time: 1, rate: 1 },
      { time: 2, rate: 9 },
      { time: 3, rate: 3 },
    ])
    const many = Array.from({ length: MAX_ROWS + 5 }, (_, index) => ({ time: index }))
    expect(mergeRows([], many)[0]!.time).toBe(5)
  })

  it('强平同一毫秒的两笔不同的都留，重复并入同一笔只留一份', () => {
    const a = toRow({ id: 'a', time: 5, price: 100, amount: 1, side: 'sell' })
    const b = toRow({ id: 'b', time: 5, price: 101, amount: 2, side: 'buy' })
    expect(mergeRows([a], [a, b], 'liquidations')).toHaveLength(2)
    expect(fromRow(b)).toMatchObject({ time: 5, price: 101, amount: 2, side: 'buy' })
  })

  it('落盘后重开还在（接入以来的都在）；文件读不懂当没有、不抛', async () => {
    dir = await mkdtemp(join(tmpdir(), 'derivatives-'))
    const first = createDerivativesStore(dir)
    await first.merge('liquidations', 'BTCUSDT-PERP.OKX', [{ time: 1, price: 2, amount: 3, sell: 1 }])
    await first.close()
    const second = createDerivativesStore(dir)
    expect(await second.read('liquidations', 'BTCUSDT-PERP.OKX')).toEqual([{ time: 1, price: 2, amount: 3, sell: 1 }])
    await second.close()
    const file = join(dir, 'liquidations', 'BTCUSDT-PERP~2eOKX.json')
    expect(JSON.parse(await readFile(file, 'utf8'))).toHaveLength(1)
    const broken = createDerivativesStore(dir, () => {})
    await broken.merge('liquidations', 'X', [{ time: 1 }])
    await broken.close()
  })

  it('清空：内存与磁盘都清，还没落盘的写也不会又冒出来；清完能继续并入', async () => {
    dir = await mkdtemp(join(tmpdir(), 'derivatives-'))
    const store = createDerivativesStore(dir)
    await store.merge('funding', 'BTCUSDT-PERP.OKX', [{ time: 1, fundingRate: 0.01 }])
    await store.close()
    await store.merge('liquidations', 'BTCUSDT-PERP.OKX', [{ time: 2, price: 1, amount: 1, sell: 1 }])
    await store.clear()
    expect(await store.read('funding', 'BTCUSDT-PERP.OKX')).toEqual([])
    expect(await store.read('liquidations', 'BTCUSDT-PERP.OKX')).toEqual([])
    await expect(access(join(dir, 'funding'))).rejects.toThrow()
    await store.merge('funding', 'BTCUSDT-PERP.OKX', [{ time: 5, fundingRate: 0.02 }])
    await store.close()
    expect(await createDerivativesStore(dir).read('funding', 'BTCUSDT-PERP.OKX')).toEqual([
      { time: 5, fundingRate: 0.02 },
    ])
    await expect(access(join(dir, 'liquidations'))).rejects.toThrow()
  })
})
