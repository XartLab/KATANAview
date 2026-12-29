// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { defaultInstrument, openingSources } from '../../connections/connect/quick-connect'
import { openSourceIds } from '../../connections/connect/connection'
import { serviceSources } from '../../connections/sources/service-sources'
import { textOf } from '../../i18n/text'
import type { ConsoleWorkspace } from '../model'
import type { Prefs } from '../../panels/kit/host'

// 仅由首次打开和内置模板新建登记。连接列表、服务清单、目录可以分三次到达。
export function createOpeningSymbols(
  prefs: () => Prefs,
  show: (ids: readonly string[], status: 'pending' | { error: string } | undefined) => void,
  apply: (id: string, ids: readonly string[], symbol: string) => void,
) {
  type Request = { ids: string[]; recent: string[]; loading: boolean }
  const requests = new Map<string, Request>()
  // sources：失败时开着的行情源；开着的换了一组（多一个少一个都算），这条失败就不成立了
  const failed = new Map<string, { ids: readonly string[]; sources: readonly string[] }>()
  // 因为连不上本机服务才失败的：服务回来就不该再挡着首屏的快捷连接
  const offline = new Set<string>()
  let listed = false
  let failure: string | undefined
  let stop: (() => void) | undefined

  const stale = (sources: readonly string[]) => {
    const open = openSourceIds(prefs().connections)
    return sources.length > 0 && (open.length !== sources.length || open.some((id) => !sources.includes(id)))
  }

  /** sources：why 是按哪组行情源得出的；不给就是跟行情源无关（连不上本机服务）。 */
  function finish(id: string, why?: string, sources: readonly string[] = []) {
    // 目录迟到时行情源已经换过：按旧的那组说的话不登记
    const error = stale(sources) ? undefined : why
    const request = requests.get(id)
    const ids = request?.ids ?? failed.get(id)?.ids
    if (!ids) return
    if (error) failed.set(id, { ids, sources })
    else failed.delete(id)
    offline.delete(id)
    requests.delete(id)
    show(ids, error ? { error } : undefined)
    if (!requests.size) {
      stop?.()
      stop = undefined
    }
  }

  async function resolve(id: string, request: Request, connections: readonly string[]) {
    const sources = openingSources(serviceSources.list(), connections)
    if (!sources.length) return finish(id)
    let best: { ref: string; source: string; rank: number } | undefined
    let reason = t`已开启的行情源里没有可用的加密品种。`
    for (const source of sources) {
      if (requests.get(id) !== request) return
      if (!openSourceIds(prefs().connections).includes(source.id)) continue
      if (source.state !== 'ready') {
        reason = textOf(source.note)
        continue
      }
      try {
        const { instruments, quotes } = await source.directory()
        if (requests.get(id) !== request) return
        const crypto = instruments.filter((item) => item.category === 'crypto')
        const rank = request.recent.findIndex((ref) => crypto.some((item) => item.ref === ref))
        if (rank >= 0 && (!best || rank < best.rank)) best = { ref: request.recent[rank], source: source.id, rank }
        if (!best) {
          const fallback = defaultInstrument(crypto, quotes)
          if (fallback) best = { ref: fallback.ref, source: source.id, rank: Infinity }
        }
        if (best && (best.rank === 0 || !request.recent.length)) break
      } catch {
        reason = t`没取到行情源的品种目录，请检查网络或代理设置。`
      }
    }
    if (requests.get(id) !== request) return
    if (!best) return finish(id, reason, connections)
    finish(id)
    if (openSourceIds(prefs().connections).includes(best.source)) apply(id, request.ids, best.ref)
  }

  function advance() {
    if (!requests.size || !listed) return
    const connections = openSourceIds(prefs().connections)
    for (const [id, request] of requests) {
      if (failure || !connections.length) {
        finish(id, failure)
        if (failure) offline.add(id)
      } else if (serviceSources.listFailed()) finish(id, t`没取到行情源清单，请检查本机服务。`, connections)
      else if (!serviceSources.received()) stop ??= serviceSources.subscribe(advance)
      else if (!request.loading) {
        request.loading = true
        void resolve(id, request, connections)
      }
    }
  }

  return {
    start(workspace: ConsoleWorkspace, current?: string | null) {
      const group = workspace.layout.panes.flatMap((pane) => pane.widgets.filter((item) => item.group === 'A'))
      if (!group.some((item) => item.kind === 'chart') || group.some((item) => item.symbol)) return
      const ids = group.map((item) => item.id)
      const recent = prefs().recentSymbols
      requests.set(workspace.id, { ids, recent: current ? [...recent, current] : recent, loading: false })
      show(ids, 'pending')
      advance()
    },
    connected(error?: string) {
      listed = true
      failure = error
      // 行情源换过，旧提示就不成立了，让出快捷入口；断连的提示等 restored 清
      for (const [id, { sources }] of failed) if (!offline.has(id) && stale(sources)) finish(id)
      advance()
    },
    /** 服务恢复、列表读到了：清掉断连时留下的错误，不重新选品种。 */
    restored() {
      for (const id of offline) finish(id)
    },
    cancel: finish,
    retain(owned: ReadonlySet<string>) {
      for (const id of requests.keys()) if (!owned.has(id)) finish(id)
    },
    dispose() {
      requests.clear()
      stop?.()
    },
  }
}
