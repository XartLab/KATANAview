// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import { afterFailure, loadedTable, tableFor } from './use-board-dataset'

const table = (incomplete?: string): DatasetTable => ({
  dataset: 'cn.limitUp',
  asOf: 1,
  availableAt: 1,
  source: { provider: 'eastmoney', fallback: false, ...(incomplete ? { incomplete } : {}) },
  rows: [{ symbol: 'A' }],
})

describe('看板外壳要的表', () => {
  it('换了参数、新的还没到：是在取，不拿旧参数的表顶', () => {
    const old = loadedTable('12-24', table(), 5)
    expect(tableFor(old, '12-24').status).toBe('ready')
    expect(tableFor(old, '12-25')).toEqual({ status: 'loading' })
    expect(tableFor(null, null)).toEqual({ status: 'loading' })
  })

  it('上游写了不全就带着；重取失败留着上次的，写明停在什么时候；换了参数的失败不留旧表', () => {
    const old = loadedTable('12-24', table('80 of 86 stocks'), 5)
    expect(old.table).toMatchObject({ incomplete: '80 of 86 stocks' })
    const stopped = afterFailure(old, '12-24', new Error('x'), 9)
    expect(stopped.table).toMatchObject({ status: 'ready', rows: [{ symbol: 'A' }], stopped: { at: 5 } })
    // 接着失败，停的时刻还是最后取到的那次；取到了就不再说停。
    expect(afterFailure(stopped, '12-24', new Error('x'), 12).table).toMatchObject({ stopped: { at: 5 } })
    expect(loadedTable('12-24', table(), 15).table).not.toHaveProperty('stopped')
    expect(afterFailure(old, '12-25', new Error('x'), 9).table.status).toBe('failed')
  })
})
