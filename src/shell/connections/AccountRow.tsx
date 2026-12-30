// SPDX-License-Identifier: AGPL-3.0-only
import type { ComponentProps } from 'react'
import { AccountSummary } from '../AccountSummary'
import { ConnectionRow } from './ConnectionRow'
import { useOkxAccount } from './use-okx-account'

type AccountRowProps = Omit<ComponentProps<typeof ConnectionRow>, 'equity' | 'summary'> & {
  /** 订哪个连接的账户；null 不订。 */
  account: string | null
  summaryLabel: string
}

/** 权益和账户概览按这一行自己的账户订阅；数据没到就什么都不写，不拿 0 顶。 */
export function AccountRow({ account, summaryLabel, ...props }: AccountRowProps) {
  if (account === null) return <ConnectionRow {...props} summary={null} />
  return <LiveAccountRow {...props} account={account} summaryLabel={summaryLabel} />
}

function LiveAccountRow({ account, summaryLabel, ...props }: AccountRowProps & { account: string }) {
  const view = useOkxAccount(account)
  const state = view.live && view.state?.config ? view.state : null
  return (
    <ConnectionRow
      {...props}
      equity={state ? usdText(state.equityUsd) : undefined}
      summary={state ? <AccountSummary state={state} label={summaryLabel} /> : null}
    />
  )
}

const usdText = (value: number | null) =>
  value === null
    ? undefined
    : `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
