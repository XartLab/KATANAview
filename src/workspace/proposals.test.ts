// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import type { ActionResult } from '../panels/kit/types'
import { collectPending, createProposals } from './proposals'

beforeAll(() => activateLocale('zh-CN'))

// 接受以后要等一会儿才有结果的（切工作区先拿锁，#2295）：等的这段时间里人点拒绝、权限收回都不能先把它记成拒绝、
// 结果到了又改成接受（PR #2298 审查）。
describe('待确认：接受了、结果还没到', () => {
  const later = () => {
    const proposals = createProposals({ now: () => 1, newId: () => 'x' })
    let finish!: (result: ActionResult) => void
    const submitted = proposals.submit({
      agent: 'other:甲',
      resource: 'panels',
      op: 'switchWorkspace',
      summary: '切到工作区 2',
      detail: [],
      run: () => new Promise<ActionResult>((resolve) => (finish = resolve)),
    })
    if (!submitted.ok) throw new Error(submitted.message)
    return { proposals, id: submitted.id, finish: (result: ActionResult) => finish(result) }
  }
  const stateOf = (proposals: ReturnType<typeof createProposals>, id: string) =>
    proposals.store.state.items.find((item) => item.id === id)?.state

  it('等结果时拒绝、权限收回、再接受一次都不动它；结果到了记成接受', async () => {
    const { proposals, id, finish } = later()
    const accepted = proposals.accept(id)
    expect(proposals.reject(id)).toMatchObject({ ok: false })
    expect(proposals.rejectWhere('other:甲', ['panels'], '权限收回')).toBe(0)
    expect(proposals.accept(id)).toMatchObject({ ok: false })
    expect(stateOf(proposals, id)).toBe('running')
    // 界面上还算等着的：没有结果之前不进「最近处理的」。
    expect(collectPending(proposals.store.state.items, [], [])[0].state).toBe('pending')
    finish({ ok: true })
    expect(await accepted).toEqual({ ok: true })
    expect(stateOf(proposals, id)).toBe('accepted')
  })

  it('结果是失败就记成拒绝、写明原因', async () => {
    const { proposals, id, finish } = later()
    const accepted = proposals.accept(id)
    finish({ ok: false, message: '这个工作区在另一个窗口里开着' })
    expect(await accepted).toMatchObject({ ok: false })
    expect(proposals.store.state.items[0]).toMatchObject({ state: 'rejected', outcome: '这个工作区在另一个窗口里开着' })
  })
})
