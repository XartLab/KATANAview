// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { batchCounts, decodeBatches, revertPlan, type ImportBatch } from './import-batches'

const batch: ImportBatch = {
  id: 'imp-1',
  seq: 2,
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

  it('存了再读回来一样；认不得的批次与条目丢掉，按写入序号新的在前', () => {
    // 时间比别人晚但序号小：照样排后面。
    const older = { ...batch, id: 'imp-0', seq: 1, at: 500 }
    const raw = JSON.stringify([
      older,
      batch,
      { id: 3 },
      { ...batch, id: 'imp-x', seq: 1.5, entries: [{ op: 'eaten' }] },
    ])
    const read = decodeBatches(raw)
    expect(read.map((item) => item.id)).toEqual(['imp-1', 'imp-x', 'imp-0'])
    expect(read[0]).toEqual(batch)
    expect(read[1].entries).toEqual([])
    expect(decodeBatches('not json')).toEqual([])
  })
})
