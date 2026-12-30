// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import type { ComponentProps, ReactNode } from 'react'
import { expect, it, vi } from 'vite-plus/test'
import { AccountRow } from './AccountRow'

// 每一行订自己那个连接的账户；数据没到不写权益，不拿 0 顶。
const views: Record<string, unknown> = {
  c1: { live: true, state: { config: { uid: '1' }, equityUsd: 1234.5 } },
  c2: { live: true, state: { config: { uid: '2' }, equityUsd: 99 } },
  c3: { live: true, state: { config: null, equityUsd: 0 } },
}
vi.mock('./use-okx-account', () => ({ useOkxAccount: (connection: string) => views[connection] }))
vi.mock('../AccountSummary', () => ({
  AccountSummary: ({ state }: { state: { config: { uid: string } } }) => <i>uid {state.config.uid}</i>,
}))
vi.mock('./ConnectionRow', () => ({
  ConnectionRow: ({ equity, summary }: { equity?: string; summary: ReactNode }) => (
    <div>
      [{equity}]{summary}
    </div>
  ),
}))

const row = (account: string | null) =>
  renderToStaticMarkup(
    <AccountRow
      {...({} as Omit<ComponentProps<typeof AccountRow>, 'account' | 'summaryLabel'>)}
      account={account}
      summaryLabel="账户"
    />,
  )

it('两个账户各写各的权益和概览；没数据、没订的行什么都不写', () => {
  expect(row('c1')).toBe('<div>[$1,234.50]<i>uid 1</i></div>')
  expect(row('c2')).toBe('<div>[$99.00]<i>uid 2</i></div>')
  expect(row('c3')).toBe('<div>[]</div>')
  expect(row(null)).toBe('<div>[]</div>')
})
