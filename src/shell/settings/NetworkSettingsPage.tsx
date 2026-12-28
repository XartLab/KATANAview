// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import {
  createNetworkProxyClient,
  type EffectiveProxy,
  type NetworkProxyClient,
  type ProxyFailure,
  type ProxyMode,
  type ProxyState,
  type ProxyTestResult,
} from '../../connections/service/network-proxy'
import { localService } from '../../connections/service/local-service'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { TextInput } from '../../ui/TextInput'
import { useLocalService } from '../connections/LocalServiceStatus'
import { changeOf, draftOf, isDirty, schemeLabel, type ProxyDraft } from './network-settings-model'
import type { SettingsPageProps } from './settings-types'

// 「设置 › 网络」：出网代理（#1609）。本机服务连交易所（OKX、币安）的 REST 与 WebSocket 共用这一个设置，全局一个、不按连接分（用户 2026-11-06 定，照 ATAS）。
// 三选一照 Telegram Desktop「设置 › 高级 › 连接类型」（不用代理 / 使用系统代理 / 自定义，2026-11-06 读自 issue #1609 的参照，原页待核对）；
// 「跟随系统」的说法照 VS Code 的 http.proxy（留空跟随系统）；自定义的字段照 ATAS：类型（HTTP / SOCKS5）、主机、端口、用户名、密码（字段名凭记忆，待核对）。
// 跟随系统、不用代理选了就生效；自定义要填全再点「保存」（几个字段一起才算一次设置，不能每敲一个字就换一次路）。
// 「测试」试表单里现填的（不用先保存），连一次 OKX 的公开时间接口，回通没通与延迟。用户名和密码只写不读：保存后输入框是空的、写「已保存」，
// 不动它们保存时服务保留原来的；两个都清空再保存是删掉。保险箱用不了（网页版）时这两项灰着、写原因，其余照常。
// 设置项的 id 在 settings-pages.ts 的登记表里。

export function NetworkSettingsPage({ show }: SettingsPageProps) {
  const { t } = useLingui()
  const service = useLocalService()
  const connected = service.status === 'connected'
  const [loaded, setLoaded] = useState<{ state: ProxyState } | { failure: ProxyFailure } | null>(null)
  // 每次保存成功换一个 key，表单草稿按服务回来的现状重新起（渲染时不调整状态、不在 effect 里同步 state）。
  const [version, setVersion] = useState(0)
  const [client, setClient] = useState<NetworkProxyClient | null>(null)

  useEffect(() => {
    if (!connected) return
    const endpoint = localService.endpoint()
    if (!endpoint) return
    let live = true
    const next = createNetworkProxyClient(endpoint)
    void next.get().then((reply) => {
      if (!live) return
      setClient(next)
      setLoaded('state' in reply ? { state: reply.state } : { failure: reply })
    })
    return () => {
      live = false
    }
  }, [connected])

  if (!show('proxy')) return null
  const note = !connected
    ? t`本机服务没连上：连上以后才能看和改网络设置。`
    : !loaded
      ? t`正在读…`
      : 'failure' in loaded
        ? loaded.failure.message
        : null
  if (note !== null || !loaded || !('state' in loaded) || !client)
    return (
      <div className="kc-settings-rows">
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {t`代理`}
            <small role="status">{note}</small>
          </span>
        </div>
      </div>
    )
  return (
    <ProxyForm
      key={version}
      state={loaded.state}
      client={client}
      onSaved={(state) => {
        setLoaded({ state })
        setVersion((current) => current + 1)
      }}
    />
  )
}

function ProxyForm({
  state,
  client,
  onSaved,
}: {
  state: ProxyState
  client: NetworkProxyClient
  onSaved: (state: ProxyState) => void
}) {
  const { t } = useLingui()
  const [draft, setDraft] = useState<ProxyDraft>(() => draftOf(state))
  const [busy, setBusy] = useState<'saving' | 'testing' | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [tested, setTested] = useState<ProxyTestResult | null>(null)
  const edit = (patch: Partial<ProxyDraft>) => {
    setDraft((current) => ({ ...current, ...patch }))
    setTested(null)
    setSaveError(null)
  }

  const effectiveText = (effective: EffectiveProxy): string => {
    if (effective.source === 'direct') return t`直连`
    if (effective.source === 'invalid')
      return t`代理地址写得不对（环境变量或系统里的），请求会失败：检查它，或在这里选「自定义」`
    const via = `${schemeLabel(effective.scheme)} ${effective.host}${effective.port === null ? '' : `:${effective.port}`}`
    if (effective.source === 'system') return t`系统代理 ${via}`
    if (effective.source === 'environment') return t`环境变量里的代理 ${via}`
    return t`自定义代理 ${via}`
  }

  const change = changeOf(draft)
  const dirty = isDirty(draft, state)
  const custom = draft.mode === 'custom'
  const vaultDown = state.vault.state === 'unavailable'

  const save = async (next = change): Promise<boolean> => {
    if (!next) return false
    setBusy('saving')
    setSaveError(null)
    const reply = await client.save(next)
    setBusy(null)
    if ('state' in reply) onSaved(reply.state)
    else setSaveError(reply.message)
    return 'state' in reply
  }
  const pickMode = (mode: ProxyMode) => {
    edit({ mode })
    // 跟随系统、不用代理没有别的字段要填：选了就存（存失败了选中的退回服务那边现在的）。自定义等填完点保存。
    if (mode !== 'custom')
      void save({ mode }).then((saved) => {
        if (!saved) setDraft((current) => ({ ...current, mode: state.mode }))
      })
  }
  const test = async () => {
    if (!change) return
    setBusy('testing')
    setTested(null)
    const result = await client.test(change)
    setBusy(null)
    setTested(result)
  }

  const modes: readonly (readonly [ProxyMode, string])[] = [
    ['system', t`跟随系统`],
    ['none', t`不用代理`],
    ['custom', t`自定义`],
  ]
  return (
    <div className="kc-settings-rows">
      <div className="kc-alert-row">
        <span className="kc-alert-label">
          {t`代理`}
          <small>
            {t`本机服务连交易所（OKX、币安）用的网络代理，行情与账户共用。跟随系统会读系统的代理设置（桌面版）或环境变量 HTTPS_PROXY`}
          </small>
        </span>
        <Segmented label={t`代理`} value={draft.mode} options={modes} onValue={(mode) => pickMode(mode as ProxyMode)} />
      </div>
      <div className="kc-alert-row">
        <span className="kc-alert-label">
          {t`现在`}
          <small role="status">{effectiveText(state.effective)}</small>
        </span>
      </div>
      {custom && (
        <>
          <div className="kc-alert-row">
            <span className="kc-alert-label">{t`类型`}</span>
            <Segmented
              label={t`代理类型`}
              value={draft.kind}
              options={[
                ['http', 'HTTP'],
                ['socks5', 'SOCKS5'],
              ]}
              onValue={(kind) => edit({ kind: kind === 'socks5' ? 'socks5' : 'http' })}
            />
          </div>
          <div className="kc-alert-row kc-net-field">
            <span className="kc-alert-label">{t`主机`}</span>
            <TextInput
              aria-label={t`代理主机`}
              autoComplete="off"
              spellCheck={false}
              value={draft.host}
              onChange={(event) => edit({ host: event.target.value })}
            />
          </div>
          <div className="kc-alert-row kc-net-field">
            <span className="kc-alert-label">{t`端口`}</span>
            <TextInput
              aria-label={t`代理端口`}
              autoComplete="off"
              inputMode="numeric"
              value={draft.port}
              onChange={(event) => edit({ port: event.target.value })}
            />
          </div>
          <div className="kc-alert-row kc-net-field">
            <span className="kc-alert-label">
              {t`用户名`}
              <small>
                {vaultDown
                  ? state.vault.state === 'unavailable'
                    ? state.vault.reason
                    : ''
                  : state.credentials === 'saved'
                    ? t`已保存，不显示；留空不改，两项都清空再保存是删除`
                    : state.credentials === 'unreadable'
                      ? t`已保存的用户名和密码读不出来（主密钥换过或文件损坏），需要重新填写`
                      : t`代理不要求验证就留空`}
              </small>
            </span>
            <TextInput
              aria-label={t`代理用户名`}
              autoComplete="off"
              spellCheck={false}
              disabled={vaultDown}
              value={draft.username}
              onChange={(event) => edit({ username: event.target.value, authTouched: true })}
            />
          </div>
          <div className="kc-alert-row kc-net-field">
            <span className="kc-alert-label">{t`密码`}</span>
            <TextInput
              aria-label={t`代理密码`}
              type="password"
              autoComplete="new-password"
              disabled={vaultDown}
              value={draft.password}
              onChange={(event) => edit({ password: event.target.value, authTouched: true })}
            />
          </div>
        </>
      )}
      <div className="kc-alert-row">
        <span className="kc-alert-label">
          {t`测试`}
          <small role="status">
            {busy === 'testing'
              ? t`正在测试…`
              : tested === null
                ? t`用上面填的设置连一次 OKX 的公开时间接口，不用先保存`
                : tested.ok
                  ? t`通了，延迟 ${tested.latencyMs} 毫秒`
                  : tested.message}
          </small>
          {saveError !== null && <small role="alert">{saveError}</small>}
          {!state.persistent && (
            <small>{t`本机服务没有数据目录：这个设置只在这次运行里有效，重启就回到跟随系统`}</small>
          )}
        </span>
        <span className="kc-field-color">
          <Button size="sm" disabled={busy !== null || change === null} onClick={() => void test()}>
            {t`测试`}
          </Button>
          {custom && (
            <Button size="sm" disabled={busy !== null || change === null || !dirty} onClick={() => void save()}>
              {t`保存`}
            </Button>
          )}
        </span>
      </div>
    </div>
  )
}
