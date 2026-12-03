// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { requestKitHistory, type KitHistorySnapshot } from '../../connections/kit-history'
import { localService, type ServiceEndpoint } from '../../connections/local-service'
import { KitHistoryView } from './KitHistoryView'

export function KitHistorySection() {
  const { t } = useLingui()
  const service = useSyncExternalStore(localService.subscribe, localService.get)
  const [state, setState] = useState<{ endpoint: ServiceEndpoint | null; snapshot: KitHistorySnapshot }>({
    endpoint: null,
    snapshot: { status: 'idle' },
  })
  const revision = useRef(0)
  const starting = useRef(false)
  const active = useRef<AbortController | null>(null)

  useEffect(() => {
    if (service.status !== 'connected') return
    const controller = new AbortController()
    active.current = controller
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      const endpoint = localService.endpoint()
      const mine = revision.current
      if (endpoint && !starting.current) {
        try {
          const value = await requestKitHistory(endpoint, 'status', fetch, controller.signal)
          if (!controller.signal.aborted && mine === revision.current) setState({ endpoint, snapshot: value })
        } catch (error) {
          if (!controller.signal.aborted && mine === revision.current)
            setState({
              endpoint,
              snapshot: { status: 'error', message: error instanceof Error ? error.message : t`无法读取历史模拟状态` },
            })
        }
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void poll(), 3000)
    }
    void poll()
    return () => {
      controller.abort()
      active.current = null
      clearTimeout(timer)
    }
  }, [service.status, t])

  const start = async () => {
    const endpoint = localService.endpoint()
    const controller = active.current
    if (!endpoint || !controller) {
      setState({ endpoint: null, snapshot: { status: 'error', message: t`本机服务未连接` } })
      return
    }
    const mine = ++revision.current
    starting.current = true
    setState({ endpoint, snapshot: { status: 'running' } })
    try {
      const value = await requestKitHistory(endpoint, 'start', fetch, controller.signal)
      if (!controller.signal.aborted && mine === revision.current) setState({ endpoint, snapshot: value })
    } catch (error) {
      if (!controller.signal.aborted && mine === revision.current)
        setState({
          endpoint,
          snapshot: { status: 'error', message: error instanceof Error ? error.message : t`无法启动历史模拟` },
        })
    } finally {
      starting.current = false
    }
  }
  const endpoint = localService.endpoint()
  const snapshot: KitHistorySnapshot =
    service.status !== 'connected'
      ? { status: 'error', message: t`本机服务未连接` }
      : endpoint && endpoint.url === state.endpoint?.url && endpoint.token === state.endpoint.token
        ? state.snapshot
        : { status: 'idle' }
  return <KitHistoryView snapshot={snapshot} onRun={() => void start()} />
}
