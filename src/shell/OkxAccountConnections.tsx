// SPDX-License-Identifier: AGPL-3.0-only
import { Wallet } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import type { AccountState } from '@katanaview/market/wire'
import {
  describeOkxLights,
  okxCredentialsClient,
  type CredentialResult,
  type CredentialStatus,
  type Light,
  type OkxAccountStore,
} from '../connections/okx-account'
import { describeLocalService, localService, type LocalServiceMonitor } from '../connections/local-service'
import { Button } from '../ui/Button'
import { Led } from '../ui/Led'
import { TextInput } from '../ui/TextInput'
import { useLocalService } from './LocalServiceStatus'
import { useOkxAccount, useServiceSourceInfos } from './use-okx-account'

// 连接窗里的 OKX 模拟盘一节（#405）：三盏灯（行情 / 账户 / 能否下单）各说各的；填 / 删模拟盘密钥；连上后的账户概览。
// 密钥只活在这个表单的输入框里：点「保存并连接」时经一次 PUT 交给本机服务，成功就清空输入框；界面不存、不显示，也没有读回来的接口。
// 这一版账户只读，「能否下单」恒为不能（原因写明）；不画假数据：没连上就是空态。

type Notice = { kind: 'error' | 'ok'; text: string }

const FAILURE_TEXT: Record<string, string> = {
  invalid: '填的内容格式不对',
  rejected: 'OKX 拒绝了这把密钥',
  vault_unavailable: '这台电脑上没有可用的系统钥匙串，密钥存不了',
  unauthorized: '本机服务不认这个界面（服务重启过？）',
  network: '连不上本机服务',
}

const failureText = (result: Extract<CredentialResult, { ok: false }>) =>
  `${FAILURE_TEXT[result.error] ?? '操作失败'}：${result.message}`

const usd = (value: number | null) =>
  value === null ? '—' : value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function LightRow({ light }: { light: Light }) {
  return (
    <div role="row" className="kc-table-row">
      <span role="cell">
        <Led state={light.led} label={`${light.name}：${light.text}`} />
      </span>
      <span role="cell" className="kc-okx-light-name">
        <b>{light.name}</b>
        <small>{light.text}</small>
      </span>
      <span role="cell">{light.detail}</span>
    </div>
  )
}

function Summary({ state }: { state: AccountState }) {
  const open = state.orders.filter((order) => order.state === 'live' || order.state === 'partially_filled')
  return (
    <div className="kc-okx-summary">
      <div className="kc-table kc-connections kc-okx-account" role="table" aria-label="OKX 模拟盘账户">
        <div role="row" className="kc-table-row is-head">
          <span role="columnheader" />
          <span role="columnheader">项目</span>
          <span role="columnheader">现状</span>
        </div>
        {[
          ['总权益（美元）', usd(state.equityUsd)],
          ['币种', state.balances.length === 0 ? '无' : state.balances.map((item) => item.ccy).join('、')],
          ['持仓', `${state.positions.length} 个`],
          ['在途委托', `${open.length} 张`],
          ['近期成交', `${state.fills.length} 笔`],
          ['持仓模式', state.config ? `${state.config.positionModeName}（${state.config.positionMode}）` : '—'],
        ].map(([name, value]) => (
          <div role="row" className="kc-table-row" key={name}>
            <span role="cell" />
            <span role="cell">{name}</span>
            <span role="cell">{value}</span>
          </div>
        ))}
      </div>
      {state.alerts.length > 0 && (
        <ul className="kc-okx-alerts" aria-label="外部下单">
          {state.alerts.map((alert) => (
            <li key={alert.id}>{alert.message}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function OkxAccountConnections({
  monitor,
  account,
}: {
  monitor?: LocalServiceMonitor
  /** 测试里换成自己的账户订阅；不给就是应用里共用的那个。 */
  account?: OkxAccountStore
}) {
  const source = monitor ?? localService
  const service = useLocalService(monitor)
  const infos = useServiceSourceInfos()
  const accountView = useOkxAccount(account)
  const info = infos.find((item) => item.id === 'okx') ?? null
  const up = service.status === 'connected'
  const lights = describeOkxLights(info, { up, reason: describeLocalService(service).label })
  const usable = up && info !== null

  const [status, setStatus] = useState<CredentialStatus | null>(null)
  const [apiKey, setApiKey] = useState('')
  const [apiSecret, setApiSecret] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)

  // 账户那盏灯变了（连上、被拒、断开……）就再问一次服务：有没有存过密钥、保险箱能不能用、读到的账户配置。
  const accountKey = `${lights.account.led}|${lights.account.text}`
  useEffect(() => {
    if (!usable) return
    const endpoint = source.endpoint()
    if (!endpoint) return
    let cancelled = false
    void okxCredentialsClient(endpoint)
      .status()
      .then((result) => {
        if (!cancelled && result.ok) setStatus(result.status)
      })
    return () => {
      cancelled = true
    }
  }, [usable, accountKey, source])

  const act = async (
    run: (client: ReturnType<typeof okxCredentialsClient>) => Promise<CredentialResult>,
    done: string,
  ) => {
    const endpoint = source.endpoint()
    if (!endpoint) {
      setNotice({ kind: 'error', text: FAILURE_TEXT.network })
      return
    }
    setBusy(true)
    setNotice(null)
    const result = await run(okxCredentialsClient(endpoint))
    setBusy(false)
    if (!result.ok) {
      setNotice({ kind: 'error', text: failureText(result) })
      return
    }
    setStatus(result.status)
    setNotice({ kind: 'ok', text: done })
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const input = { apiKey, apiSecret, passphrase }
    void act(async (client) => {
      const result = await client.save(input)
      // 交出去了就不在界面里留着：成功清空；失败（被拒、格式不对）留着让人改。
      if (result.ok) {
        setApiKey('')
        setApiSecret('')
        setPassphrase('')
      }
      return result
    }, '已加密保存在本机，正在连接 OKX 模拟盘…')
  }

  const unavailable = status?.vault.state === 'unavailable' ? status.vault.reason : null
  const risky = status?.config?.permissions.filter((item) => item === 'trade' || item === 'withdraw') ?? []

  return (
    <section className="kc-okx" aria-label="OKX 模拟盘">
      <div
        className="kc-table kc-connections kc-service-connections kc-okx-lights"
        role="table"
        aria-label="OKX 模拟盘状态"
      >
        <div role="row" className="kc-table-row is-head">
          <span role="columnheader">状态</span>
          <span role="columnheader">
            <Wallet aria-hidden="true" /> OKX 模拟盘
          </span>
          <span role="columnheader">说明</span>
        </div>
        <LightRow light={lights.market} />
        <LightRow light={lights.account} />
        <LightRow light={lights.trading} />
      </div>
      {usable && (
        <form className="kc-okx-keys" onSubmit={submit} aria-label="OKX 模拟盘密钥" autoComplete="off">
          <label htmlFor="okx-api-key">API Key</label>
          <TextInput
            id="okx-api-key"
            type="password"
            size="sm"
            autoComplete="off"
            spellCheck={false}
            value={apiKey}
            disabled={busy || unavailable !== null}
            onChange={(event) => setApiKey(event.target.value)}
          />
          <label htmlFor="okx-api-secret">Secret Key</label>
          <TextInput
            id="okx-api-secret"
            type="password"
            size="sm"
            autoComplete="off"
            spellCheck={false}
            value={apiSecret}
            disabled={busy || unavailable !== null}
            onChange={(event) => setApiSecret(event.target.value)}
          />
          <label htmlFor="okx-passphrase">口令（Passphrase）</label>
          <TextInput
            id="okx-passphrase"
            type="password"
            size="sm"
            autoComplete="off"
            spellCheck={false}
            value={passphrase}
            disabled={busy || unavailable !== null}
            onChange={(event) => setPassphrase(event.target.value)}
          />
          <div className="kc-okx-actions">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={busy || unavailable !== null || apiKey === '' || apiSecret === '' || passphrase === ''}
            >
              保存并连接
            </Button>
            {status?.configured && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() => void act((client) => client.clear(), '已删除密钥，账户已断开')}
              >
                删除密钥
              </Button>
            )}
            {status?.configured && <span className="k-help">已保存一份密钥（不再显示）</span>}
          </div>
          {unavailable !== null && (
            <p className="kc-okx-note is-error" role="alert">
              密钥保险箱用不了，不能保存：{unavailable}
            </p>
          )}
          {notice && (
            <p
              className={`kc-okx-note ${notice.kind === 'error' ? 'is-error' : 'is-ok'}`}
              role={notice.kind === 'error' ? 'alert' : 'status'}
            >
              {notice.text}
            </p>
          )}
          {risky.length > 0 && (
            <p className="kc-okx-note is-warn">
              这把密钥带有「{risky.join('、')}」权限。KATANA 现在只读账户，建议到 OKX 换成只读密钥。
            </p>
          )}
          <p className="k-help kc-okx-help">
            只用 OKX 模拟交易（Demo Trading）的
            API，权限选「只读」。密钥由本机服务加密保存在这台电脑上，界面不留存、也不会再显示；实盘密钥会被 OKX 拒绝。
          </p>
        </form>
      )}
      {usable && accountView.live && accountView.state && <Summary state={accountView.state} />}
    </section>
  )
}
