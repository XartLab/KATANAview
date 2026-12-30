// SPDX-License-Identifier: AGPL-3.0-only
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { MoreHorizontal } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import {
  connectionName,
  CUSTOM_API,
  isLocalPathConnection,
  isPublicMarket,
  isProcessConnection,
  needsForm,
  needsSecretsFor,
  type Connection,
} from '../../connections/connect/connection'
import { channelName } from '../../connections/connect/connection-list'
import { missingComponent, rowProblems } from '../../connections/connect/connection-next'
import { CHANNELS, type ConnectionChannels } from '../../connections/connect/connection-state'
import { DialogMenuContent } from '../../ui/DialogMenuContent'
import { Button } from '../../ui/Button'
import { iconButtonClass } from '../../ui/IconButton'
import { ProviderMark } from './ProviderMark'

// 连接表的一行：图标、名字、一个状态词、一个主操作，别的都在行尾菜单里（2026-12-30 用户定：第一眼不铺开）。
// 账户那几行缩进在它那家交易所下面：不再画图标，写账户名、模拟标记、权益。
// 有问题才在下面多一行：原因，后面跟着能点的下一步。没有下单入口。

export type TestResult = { ok: boolean; text: string }

type State = { tone: 'ok' | 'warn' | 'danger' | 'off'; text: string }

export function ConnectionRow({
  connection,
  nested = false,
  channels,
  warnings,
  uid,
  equity,
  test,
  testing,
  summary,
  connectedText,
  connectedWarn = false,
  fixed = false,
  placeholder = false,
  menu,
  extra,
  onToggle,
  onRestart,
  onAutoConnect,
  onTest,
  onSettings,
  onDelete,
}: {
  connection: Connection
  /** 是交易所下面的一个账户。 */
  nested?: boolean
  channels: ConnectionChannels
  /** 服务给的提醒（比如密钥带提现权限）。 */
  warnings: readonly string[]
  /** 密钥对应的交易所账户 UID（保存时验过的）；没有就不写。 */
  uid?: string | undefined
  /** 账户权益（美元），连上了才有。 */
  equity?: string | undefined
  /** 连着的时候状态写什么（A 股数据写更新到哪天）；不给写「已连接」。 */
  connectedText?: string | undefined
  /** 连着但数据停住了：状态字按警告色。 */
  connectedWarn?: boolean | undefined
  /** 自带的一行（A 股数据）：不能删，也没有要填的。 */
  fixed?: boolean
  /** 列表里还没有这条连接的占位行：改这条连接的菜单项（设置、自动连接）不摆。 */
  placeholder?: boolean
  /** 这一行菜单里自己的几项。 */
  menu?: ReactNode
  /** 这一行下面要说的话。 */
  extra?: ReactNode
  test: TestResult | null
  testing: boolean
  /** 连上的账户概览，画在「详情」里。 */
  summary: ReactNode
  onToggle: () => void
  /** 本机进程没起来：停掉再起一次。 */
  onRestart: () => void
  onAutoConnect: (next: boolean) => void
  onTest: () => void
  onSettings: () => void
  onDelete: () => Promise<string | null>
}) {
  const { t } = useLingui()
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [showSummary, setShowSummary] = useState(false)
  // 读本机文件夹的连接（本地通达信）：没有连接 / 断开与自动连接（路径存着就是连着）。
  const local = isLocalPathConnection(connection)
  const process = isProcessConnection(connection)
  const provider = connectionName({ ...connection, autoName: true, env: 'live' })
  // 账户行写用户起的名字，没起就写 UID；读屏名字带上交易所。
  const title = !nested
    ? connectionName(connection)
    : connection.autoName
      ? uid !== undefined
        ? `UID ${uid}`
        : t`账户`
      : connection.name
  const name = nested ? `${provider} ${title}` : title

  const problems = rowProblems(connection, channels)
  // 一个词说清这一行：账户行看账户那条通道（行情通着不等于账户连上了），别的看行情。
  const quotes = channels.market.status
  const { status } = channels[nested || (quotes.kind === 'unavailable' && quotes.na) ? 'account' : 'market']
  const state = ((): State => {
    if (!connection.on && !local) return { tone: 'off', text: t`已断开` }
    switch (status.kind) {
      case 'connected':
        return { tone: connectedWarn ? 'warn' : 'ok', text: connectedText ?? t`已连接` }
      case 'idle':
      case 'manual':
        return { tone: 'off', text: t`已断开` }
      case 'verifying':
      case 'reconnecting':
        return { tone: 'warn', text: t`连接中` }
      case 'unconfigured':
        // 账户存过密钥却用不了（读不出来、被拒）是出错，不是没填。
        return nested && !status.noCredentials
          ? { tone: 'danger', text: t`连不上` }
          : { tone: 'warn', text: t`还没填好` }
      case 'unavailable':
        return { tone: 'danger', text: t`连不上` }
      case 'error':
        return { tone: 'danger', text: t`连不上` }
    }
  })()

  const remove = async () => {
    setDeleting(true)
    setDeleteError(null)
    const message = await onDelete()
    setDeleting(false)
    if (message !== null) setDeleteError(message)
  }
  const toggleText = connection.on ? t`断开` : t({ message: '连接', context: '连接按钮' })
  // 主操作只有一个：断着的连上；账户和本机进程连着的断开。只有行情的连着就不摆按钮，断开在菜单里。
  const toggles = !local && (!connection.on || nested || process)
  // 「详情」里逐项写行情、账户、能否下单；跟这条连接无关的（只有行情的没有账户）不写。
  const facts = CHANNELS.filter((id) => {
    const { status: each } = channels[id]
    // BIT 美股那一行摆在行情里，账户状态也要写。
    return (
      !(each.kind === 'unavailable' && each.na) &&
      (id === 'market' || nested || process || (id === 'account' && connection.provider === 'bit'))
    )
  })

  return (
    <li className={`kc-conn-row${nested ? ' is-account' : ''}`} aria-label={name}>
      <div className="kc-conn-cells">
        {!nested && <ProviderMark provider={connection.provider} size={32} />}
        <span className="kc-conn-name">
          <b title={title}>{title}</b>
          {nested && connection.env === 'demo' && <span className="kc-conn-demo">{t`模拟`}</span>}
        </span>
        <span className="kc-conn-equity">{equity}</span>
        <span className="kc-conn-state" data-tone={state.tone}>
          {state.text}
        </span>
        <span className="kc-conn-act">
          {toggles && (
            <Button
              size="sm"
              variant={connection.on ? undefined : 'primary'}
              onClick={onToggle}
              aria-label={connection.on ? t`断开 ${name}` : t`连接 ${name}`}
            >
              {toggleText}
            </Button>
          )}
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger className={iconButtonClass()} aria-label={t`${name} 的更多操作`} title={t`更多`}>
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DialogMenuContent align="end">
            {!toggles && !local && <DropdownMenuItem onSelect={onToggle}>{toggleText}</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => setShowSummary(!showSummary)}>
              {showSummary ? t`收起详情` : t`详情`}
            </DropdownMenuItem>
            {menu}
            {!isPublicMarket(connection) && (needsForm(connection.provider) || connection.provider === CUSTOM_API) && (
              <DropdownMenuItem onSelect={onSettings}>{t`设置…`}</DropdownMenuItem>
            )}
            <DropdownMenuItem disabled={testing} onSelect={onTest}>
              {t`测试连接`}
            </DropdownMenuItem>
            {!local && !placeholder && (
              <DropdownMenuCheckboxItem
                checked={connection.autoConnect}
                onCheckedChange={(next) => onAutoConnect(next === true)}
              >
                {t`启动时自动连接`}
              </DropdownMenuCheckboxItem>
            )}
            {!fixed && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => {
                    setDeleteError(null)
                    setConfirming(true)
                  }}
                >
                  {nested ? t`解绑账户…` : t`删除…`}
                </DropdownMenuItem>
              </>
            )}
          </DialogMenuContent>
        </DropdownMenu>
      </div>
      {confirming && (
        <div className="kc-conn-line" role="group" aria-label={t`删除 ${name}`}>
          <p className="kc-conn-confirm">
            {local
              ? t`删除「${name}」？服务里保存的路径也会一起删掉，通达信的文件不会动。`
              : nested
                ? t`解绑「${name}」？这台电脑上存的密钥会删掉。`
                : !needsSecretsFor(connection) && connection.provider !== CUSTOM_API
                  ? t`删除「${name}」？以后可以再加回来。`
                  : t`删除「${name}」？保存的密钥也会一起删掉。`}
          </p>
          <Button size="sm" variant="danger" disabled={deleting} onClick={() => void remove()}>
            {nested ? t`解绑` : t`确认删除`}
          </Button>
          <Button size="sm" disabled={deleting} onClick={() => setConfirming(false)}>
            {t`取消`}
          </Button>
        </div>
      )}
      {problems.map((problem) => (
        <div className="kc-conn-line" key={problem.text}>
          <div className="kc-conn-note" data-tone={problem.tone}>
            {missingComponent(problem.text) ? (
              <>
                {t`少了一个组件，暂时连不上。`}
                <details className="kc-conn-raw">
                  <summary>{t`详情`}</summary>
                  <code>{problem.text}</code>
                </details>
              </>
            ) : (
              problem.text
            )}
          </div>
          {process && problem.tone === 'danger' && (
            <Button size="sm" onClick={onRestart}>
              {t`重新启动`}
            </Button>
          )}
          {problem.next === 'settings' && (
            <Button size="sm" onClick={onSettings}>
              {t`改设置`}
            </Button>
          )}
          {problem.next === 'retry' && !process && (
            <Button size="sm" disabled={testing} onClick={onTest}>
              {testing ? t`正在重试…` : t`重试`}
            </Button>
          )}
        </div>
      ))}
      {extra}
      {warnings.map((warning) => (
        <p className="kc-okx-note is-warn" key={warning}>
          {warning}
        </p>
      ))}
      {test && (
        <p className={`kc-okx-note ${test.ok ? 'is-ok' : 'is-error'}`} role={test.ok ? 'status' : 'alert'}>
          {test.text}
        </p>
      )}
      {deleteError && (
        <p className="kc-okx-note is-error" role="alert">
          {deleteError}
        </p>
      )}
      {showSummary && (
        <div className="kc-conn-facts-line">
          {facts.map((id) => (
            <span key={id}>
              {channelName(id)} <b>{channels[id].text}</b>
            </span>
          ))}
          {uid !== undefined && (
            <span>
              UID <b>{uid}</b>
            </span>
          )}
        </div>
      )}
      {summary && showSummary && <div>{summary}</div>}
    </li>
  )
}
