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
  hasAccount,
  isLocalPathConnection,
  isProcessConnection,
  needsForm,
  needsSecretsFor,
  type Connection,
} from '../../connections/connect/connection'
import { missingComponent, rowProblems } from '../../connections/connect/connection-next'
import type { ConnectionChannels } from '../../connections/connect/connection-state'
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
  waiting = false,
  channels,
  warnings,
  uid,
  equity,
  test,
  testing,
  summary,
  onBind,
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
  /** 账户通道在别的账户手里（一次只接一个），等它断开。 */
  waiting?: boolean
  channels: ConnectionChannels
  /** 服务给的提醒（比如密钥带提现权限）。 */
  warnings: readonly string[]
  /** 密钥对应的交易所账户 UID（保存时验过的）；没有就不写。 */
  uid?: string | undefined
  /** 账户权益（美元），连上了才有。 */
  equity?: string | undefined
  test: TestResult | null
  testing: boolean
  /** 连上的账户概览；没有就不给「账户概览」这一项。 */
  summary: ReactNode
  /** 这家能绑账户、还没绑：给了就显示「绑定账户」。 */
  onBind?: (() => void) | undefined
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
  const lane = channels[nested ? 'account' : 'market']
  const { status } = lane
  const state = ((): State => {
    if (!connection.on && !local) return { tone: 'off', text: t`已断开` }
    switch (status.kind) {
      case 'connected':
        return { tone: 'ok', text: t`已连接` }
      case 'idle':
      case 'manual':
        return { tone: 'off', text: t`已断开` }
      case 'verifying':
      case 'reconnecting':
        return { tone: 'warn', text: t`连接中` }
      case 'unconfigured':
        // 账户存过密钥却用不了（读不出来、被拒）是出错，不是没填。
        return nested && !lane.noCredentials ? { tone: 'danger', text: t`连不上` } : { tone: 'warn', text: t`还没填好` }
      case 'unavailable':
        return waiting ? { tone: 'off', text: t`排队中` } : { tone: 'danger', text: t`连不上` }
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
  // 主操作只有一个：断着的先连上；能绑账户的绑账户；有账户的断开。只有行情的连着就不摆按钮，断开在菜单里。
  const main = local ? null : !connection.on ? 'toggle' : onBind ? 'bind' : nested || process ? 'toggle' : null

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
          {main === 'bind' && (
            <Button size="sm" variant="primary" onClick={onBind} aria-label={t`绑定 ${title} 账户`}>
              {t`绑定账户`}
            </Button>
          )}
          {main === 'toggle' && (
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
            {main !== 'toggle' && !local && <DropdownMenuItem onSelect={onToggle}>{toggleText}</DropdownMenuItem>}
            {summary && (
              <DropdownMenuItem onSelect={() => setShowSummary(!showSummary)}>
                {showSummary ? t`收起账户概览` : t`账户概览`}
              </DropdownMenuItem>
            )}
            {(nested || !hasAccount(connection.provider)) &&
              (needsForm(connection.provider) || connection.provider === CUSTOM_API) && (
                <DropdownMenuItem onSelect={onSettings}>{t`设置…`}</DropdownMenuItem>
              )}
            <DropdownMenuItem disabled={testing} onSelect={onTest}>
              {t`测试连接`}
            </DropdownMenuItem>
            {!local && (
              <DropdownMenuCheckboxItem
                checked={connection.autoConnect}
                onCheckedChange={(next) => onAutoConnect(next === true)}
              >
                {t`启动时自动连接`}
              </DropdownMenuCheckboxItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                setDeleteError(null)
                setConfirming(true)
              }}
            >
              {nested ? t`解绑账户…` : t`删除…`}
            </DropdownMenuItem>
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
      {summary && showSummary && <div>{summary}</div>}
    </li>
  )
}
