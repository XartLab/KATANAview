// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { providerName } from '../../connections/connection'
import {
  connectDetected,
  detectedStore,
  dismissSuggestion,
  requestDetected,
  suggestionFor,
  type Suggestion,
} from '../../connections/detected'
import { localService } from '../../connections/local-service'
import { Button } from '../../ui/Button'
import { usePanelHost } from './host'
import type { PanelContext } from './types'

// 缺数据的那一格里的一行就地建议（决策记录 0062 第 3 条）：「发现 QMT 账户 880001 · 连接」，点一下就存好、连上；
// 探不到就一行指向这个提供方的连接表单。不弹窗；× 之后这次打开页面期间不再出。

export function ConnectSuggestion({ provider, ctx }: { provider: string; ctx: Pick<PanelContext, 'openDialog'> }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  const { detected, dismissed } = useSyncExternalStore(detectedStore.subscribe, detectedStore.get, detectedStore.get)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // 页面刚打开时服务的地址还没拿到：等它连上（或确定没有）再问，免得先报「没发现」。
  const serviceStatus = () => localService.get().status
  const service = useSyncExternalStore(localService.subscribe, serviceStatus, serviceStatus)
  useEffect(() => {
    if (service !== 'checking') void requestDetected(localService.endpoint())
  }, [service])

  const suggestion = suggestionFor(provider, { detected, connections, dismissed })
  if (!suggestion) return null
  const name = providerName(provider)
  const openForm = () => ctx.openDialog({ type: 'connections', page: 'connections', add: { provider } })

  const connect = async (item: Extract<Suggestion, { kind: 'detected' }>) => {
    const endpoint = localService.endpoint()
    if (!endpoint) return openForm()
    setBusy(true)
    setError(null)
    const done = await connectDetected(endpoint, item, host.connectionAction)
    setBusy(false)
    if (!done.ok) setError(done.message)
  }

  const text =
    suggestion.kind === 'reconnect'
      ? t`${name} 已配置，没连上`
      : suggestion.kind === 'manual'
        ? t`没发现 ${name}`
        : provider === 'qmt'
          ? t`发现 QMT 账户 ${suggestion.summary}`
          : provider === 'engine'
            ? t`发现 k-atana 引擎`
            : t`发现 ${name}`

  return (
    <p className="kc-suggest" role="status" data-provider={provider}>
      <span title={suggestion.kind === 'detected' ? suggestion.summary : undefined}>{error ?? text}</span>
      <span aria-hidden="true">·</span>
      {suggestion.kind === 'detected' && !error ? (
        <Button variant="link" disabled={busy} onClick={() => void connect(suggestion)}>
          {busy ? t`正在连…` : t({ message: '连接', context: 'verb' })}
        </Button>
      ) : suggestion.kind === 'reconnect' && !error ? (
        <Button variant="link" onClick={() => host.connectionAction({ type: 'setOn', id: suggestion.id, on: true })}>
          {t({ message: '连接', context: 'verb' })}
        </Button>
      ) : (
        <Button variant="link" onClick={openForm}>
          {t`去连接`}
        </Button>
      )}
      <Button
        variant="link"
        className="kc-suggest-close"
        aria-label={t`不再提示`}
        onClick={() => dismissSuggestion(provider)}
      >
        ×
      </Button>
    </p>
  )
}
