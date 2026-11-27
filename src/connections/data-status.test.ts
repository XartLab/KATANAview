// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { parseDataStatus } from './data-status'

const status = (queues: unknown) => ({ warehouse: 'ready', at: 0, datasets: [], queues })

describe('数据状态里的限速队列', () => {
  it('保留每个实际队列及其独立 scope 和等待数', () => {
    expect(
      parseDataStatus(
        status([
          { source: 'market', scope: 'history', queued: 2 },
          { source: 'market', scope: 'realtime', queued: 1 },
          { source: 'other', scope: 'history', queued: 4 },
        ]),
      )?.queues,
    ).toEqual([
      { source: 'market', scope: 'history', queued: 2 },
      { source: 'market', scope: 'realtime', queued: 1 },
      { source: 'other', scope: 'history', queued: 4 },
    ])
  })

  it('只接纳非空 source/scope 和非负整数等待数', () => {
    expect(
      parseDataStatus(
        status([
          { source: '', scope: 'history', queued: 1 },
          { source: 'market', scope: '  ', queued: 1 },
          { source: 'market', scope: 'history', queued: -1 },
          { source: 'market', scope: 'history', queued: 1.5 },
          { source: 'market', scope: 'history', queued: Number.NaN },
          { source: 'market', scope: 'history', queued: 0 },
        ]),
      )?.queues,
    ).toEqual([{ source: 'market', scope: 'history', queued: 0 }])
  })

  it('队列快照缺少 queues 数组时拒绝状态', () => {
    expect(parseDataStatus({ warehouse: 'ready', at: 0, datasets: [] })).toBeNull()
  })
})

describe('主范围的队列响应', () => {
  it('解析带队列快照的数据状态并保留零等待数', () => {
    expect(
      parseDataStatus({
        warehouse: 'none',
        at: 1,
        datasets: [],
        queues: [{ source: 'binance', scope: 'spot', queued: 0 }],
      })?.queues,
    ).toEqual([{ source: 'binance', scope: 'spot', queued: 0 }])
  })
})
