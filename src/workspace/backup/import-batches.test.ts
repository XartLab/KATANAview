// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  batchCounts,
  decodeBatches,
  nextBatchSeq,
  revertibleBatches,
  revertPlan,
  type ImportBatch,
} from './import-batches'

const batch: ImportBatch = {
  id: 'imp-1',
  at: 100,
  file: 'katana-backup.zip',
  kind: 'backup',
  entries: [
    { category: 'workspaces', op: 'created', ref: 'ws-1', label: '复盘台' },
    { category: 'watchlists', op: 'replaced', ref: 'w-1', label: '核心持仓', previous: { id: 'w-1' } },
    { category: 'ledger', op: 'ledger', ref: 'b-1', label: '主账户', account: 'acc-9' },
    { category: 'workspaces', op: 'created', ref: 'ws-2', label: '盯盘' },
  ],
  failed: [{ label: '告警', message: '满了' }],
  revertedAt: null,
  revertFailed: [],
}

describe('导入记录', () => {
  it('撤回倒着撤：后写的先撤；新建的删、换掉的换回、台账撤批次', () => {
    expect(revertPlan(batch).map((step) => [step.do, step.entry.label])).toEqual([
      ['remove', '盯盘'],
      ['ledger', '主账户'],
      ['restore', '核心持仓'],
      ['remove', '复盘台'],
    ])
  })

  it('撤过的批次没有可撤的（不重复撤）', () => {
    expect(revertPlan({ ...batch, revertedAt: 200 })).toEqual([])
  })

  it('每类写了几条', () => {
    expect(batchCounts(batch)).toEqual([
      { category: 'workspaces', count: 2 },
      { category: 'watchlists', count: 1 },
      { category: 'ledger', count: 1 },
    ])
  })

  it('存了再读回来一样；认不得的批次与条目丢掉，最新的在前', () => {
    const older = { ...batch, id: 'imp-0', at: 50 }
    const raw = JSON.stringify([older, batch, { id: 3 }, { ...batch, id: 'imp-x', entries: [{ op: 'eaten' }] }])
    const read = decodeBatches(raw)
    expect(read.map((item) => item.id)).toEqual(['imp-1', 'imp-x', 'imp-0'])
    expect(read[0]).toEqual(batch)
    expect(read[1].entries).toEqual([])
    expect(decodeBatches('not json')).toEqual([])
  })

  it('偏好条目的 imported 快照往返保持原样，非法值忽略', () => {
    const withImported: ImportBatch = {
      ...batch,
      entries: [
        {
          category: 'prefs',
          op: 'created',
          ref: 'library',
          label: '脚本与收藏',
          imported: { indicatorFavorites: ['EMA'] },
        },
        {
          category: 'prefs',
          op: 'replaced',
          ref: 'library',
          label: '脚本与收藏',
          previous: { group: 'library', values: { indicatorFavorites: ['RSI'] } },
          imported: { indicatorFavorites: ['EMA'] },
        },
      ],
    }
    const read = decodeBatches(JSON.stringify([withImported]))
    expect(read[0].entries).toEqual(withImported.entries)
    const bad = decodeBatches(
      JSON.stringify([
        {
          ...batch,
          entries: [
            { category: 'prefs', op: 'created', ref: 'library', label: '脚本与收藏', imported: ['not-a-record'] },
          ],
        },
      ]),
    )
    expect(bad[0].entries).toEqual([{ category: 'prefs', op: 'created', ref: 'library', label: '脚本与收藏' }])
  })

  it('单调序号抗时钟回拨；只允许撤最近一批未撤完的，并跳过已撤完的条目（#3477）', () => {
    const first: ImportBatch = { ...batch, id: 'imp-1', seq: 1, at: 500 }
    const second: ImportBatch = { ...batch, id: 'imp-2', seq: 2, at: 100 }
    const empty: ImportBatch = { ...batch, id: 'imp-3', seq: 3, at: 600, entries: [] }
    expect(nextBatchSeq([first, second, empty])).toBe(4)
    expect(decodeBatches(JSON.stringify([first, second, empty])).map((item) => item.id)).toEqual([
      'imp-3',
      'imp-2',
      'imp-1',
    ])
    expect(revertibleBatches([first, second, empty]).map((item) => item.id)).toEqual(['imp-2'])
    expect(revertibleBatches([first, { ...second, revertedAt: 700 }, empty]).map((item) => item.id)).toEqual(['imp-1'])

    const partial: ImportBatch = {
      ...second,
      entries: second.entries.map((entry, i) => (i >= 2 ? { ...entry, reverted: true as const } : entry)),
    }
    expect(revertPlan(partial).map((step) => [step.index, step.do, step.entry.label])).toEqual([
      [1, 'restore', '核心持仓'],
      [0, 'remove', '复盘台'],
    ])
  })
})
