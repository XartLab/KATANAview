// SPDX-License-Identifier: AGPL-3.0-only
import { Wallet } from 'lucide-react'
import { ACCOUNTS_UNAVAILABLE } from '../connections/connection-view'
import { OkxAccountConnections } from './OkxAccountConnections'

// 「交易账户」一块：目前能连的只有 OKX 模拟盘（只读，三盏灯、密钥表单、账户概览，#405，仍是 OkxAccountConnections 本身）；
// 实盘账户还没有，写清楚为什么、现在能做什么，不放一个灰着的按钮。
// 以后有了更多账户种类，就用 ConnectionCard 按行情数据源同样的卡片列出来。下单永远经唯一的 Execution Gateway 与全局交易锁（决策记录 0006），不在这里。

export function AccountsPane() {
  return (
    <>
      <OkxAccountConnections />
      <div className="kc-conn-empty is-note" role="status">
        <Wallet aria-hidden="true" />
        <b>{ACCOUNTS_UNAVAILABLE.title}</b>
        <p>{ACCOUNTS_UNAVAILABLE.body}</p>
      </div>
    </>
  )
}
