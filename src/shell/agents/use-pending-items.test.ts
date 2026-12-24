// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { savePaperReceipts, withPaperReceipts } from './use-pending-items'

const receipt = {
  id: 'action:old',
  state: 'rejected',
  submittedAt: 1,
  decidedAt: 2,
  summary: '计划',
  agentName: 'Agent',
  outcome: '已撤回',
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('顶栏在热更新和重载后只读已结束的模拟计划回执（#3119）', () => {
  it.each(['{', 'null', '{"status":"loading"}', '[null,{}]'])('意外内容 %s 不影响队列', (data) => {
    vi.stubGlobal('sessionStorage', { getItem: () => data })
    expect(withPaperReceipts([])).toEqual([])
  })

  it('过期授权不恢复，同编号的当前请求优先，渲染和重复保存不重写历史', () => {
    let data = JSON.stringify([receipt, { ...receipt, state: 'pending', id: 'action:stale' }])
    const setItem = vi.fn((_key: string, value: string) => {
      data = value
    })
    vi.stubGlobal('sessionStorage', { getItem: () => data, setItem })
    const saved = withPaperReceipts([])
    expect(saved).toMatchObject([{ id: receipt.id, state: 'rejected', detail: null }])
    const current = { ...saved[0], state: 'pending' as const, decidedAt: null, detail: { qty: 1 } }
    expect(withPaperReceipts([current])).toEqual([current])
    expect(setItem).not.toHaveBeenCalled()
    savePaperReceipts([current, { ...saved[0], id: 'action:new', detail: { qty: 2 } }])
    expect(JSON.parse(data)).toEqual([{ ...receipt, id: 'action:new' }])
    savePaperReceipts(withPaperReceipts([]))
    expect(setItem).toHaveBeenCalledTimes(1)
  })
})
