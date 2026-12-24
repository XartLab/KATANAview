// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vite-plus/test'
import { tradingEnv } from '../../execution/test-env'
import { i18n } from '../../i18n/i18n'
import type { PendingItem } from '../../workspace/proposals'
import { createConsoleController } from '../../workspace/store'
import { PendingQueueDialog } from './PendingQueueDialog'
import { receiptCount } from './use-pending-items'

// 服务端渲染不挂载弹窗 Portal，只替换外壳，列表和按钮用确认窗自己的渲染逻辑。
vi.mock('../../ui/ConsoleDialog', () => ({ ConsoleDialog: ({ children }: { children: ReactNode }) => children }))

it('待确认计划下仍能看最近五条计划回执，普通记录不挤占名额，历史区没有审批按钮', async () => {
  const env = await tradingEnv()
  try {
    const controller = createConsoleController({ getItem: () => null, setItem: () => {} }, env.ledger, env.client)
    const plan: PendingItem = {
      id: 'action:waiting',
      kind: 'action',
      op: 'execution.requestPaperCycle',
      resource: 'orders',
      agent: 'script:test',
      agentKind: 'script',
      agentName: 'test',
      summary: '待确认计划',
      detail: null,
      note: '',
      state: 'pending',
      outcome: '',
      submittedAt: 50,
      decidedAt: null,
    }
    const regular = Array.from({ length: receiptCount }, (_, index): PendingItem => ({
      ...plan,
      id: 'action:ordinary-' + index,
      op: undefined,
      summary: '普通记录' + index,
      state: 'accepted',
      submittedAt: 30 - index,
      decidedAt: null,
    }))
    const receipts = Array.from({ length: receiptCount + 1 }, (_, index): PendingItem => ({
      ...plan,
      id: 'action:cycle-' + index,
      summary: '计划回执' + index,
      outcome: '已停止',
      state: 'rejected',
      submittedAt: 10 - index,
      decidedAt: 11 + index,
    }))
    const duplicate = { ...regular[0], id: receipts[1].id, summary: '重复普通记录' }
    using items = vi.spyOn(controller, 'pendingItems').mockReturnValue([plan, duplicate, ...regular, ...receipts])
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <PendingQueueDialog open controller={controller} onOpenChange={vi.fn()} onOpenBatches={vi.fn()} />
      </I18nProvider>,
    )
    expect(items).toHaveBeenCalled()
    const [waiting, done] = html.split('class="is-done"')
    expect(waiting).toContain('确认并运行')
    expect(done).toBeDefined()
    expect(done).toContain('普通记录0')
    expect(done).not.toContain('重复普通记录')
    expect(done.match(/计划回执\d+/g)).toEqual(
      receipts
        .slice(1)
        .reverse()
        .map((row) => row.summary),
    )
    expect(done).not.toContain('<button')
  } finally {
    env.dispose()
  }
})
