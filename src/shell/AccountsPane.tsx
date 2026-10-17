import { Wallet } from 'lucide-react'
import { ACCOUNTS_UNAVAILABLE } from '../connections/connection-view'

// 「交易账户」一块：现在没有可连接的账户种类，写清楚为什么、现在能做什么，不放一个灰着的按钮。
// 有了账户种类，就用 ConnectionCard 按行情数据源同样的卡片列出来。下单永远经唯一的 Execution Gateway 与全局交易锁（决策记录 0006），不在这里。

export function AccountsPane() {
  return (
    <div className="kc-conn-empty" role="status">
      <Wallet aria-hidden="true" />
      <b>{ACCOUNTS_UNAVAILABLE.title}</b>
      <p>{ACCOUNTS_UNAVAILABLE.body}</p>
    </div>
  )
}
