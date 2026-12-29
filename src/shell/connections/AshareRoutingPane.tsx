// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import '../../styles/data-sources.css'
import {
  ashareRoutingClient,
  type AshareRoutingClient,
  type RouteRow,
  type RoutingResult,
} from '../../connections/connect/ashare-routing'
import { useServiceSources } from '../../connections/sources/data-sources'
import { localService, type LocalServiceMonitor } from '../../connections/service/local-service'
import { serviceSources } from '../../connections/sources/service-sources'
import { sourceProbeClient, type SourceProbeClient } from '../../connections/sources/source-probe'
import { translateText } from '../../i18n/translate-message'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import { useLocalService } from './LocalServiceStatus'
import { SourceProbePane } from './SourceProbePane'
import { SourceMatrix, SourceNote, SourceRow } from './SourceRow'

// 「A 股数据源」（#1614，父规格 #1613）：A 股的每一种数据（品种目录、日K、复权因子、实时行情、分钟K、五档盘口、财务报表）单独选用哪个数据源，
// 一行一个能力：能力名、下拉选源、状态（现在用谁和它背后的上游、最近一次取数成没成，不能用时写原因；SourceRow）。
// 同一个组件画在两处（#3021）：「设置 › 数据源」（standalone：没连服务、读取中、读不到都写出来）与「连接」窗（这几种情况整节不显示，照旧）。照 TSP 设置页的能力路由卡片（shy3130/tick-stock-panel，MIT，2026-11-06 读其
// backend/app/data_providers/capabilities.py 的矩阵：能力 × 候选源 × 生效源 × usable）。
// 候选只列声明了这项能力并且现在就绪的；声明了没就绪的灰着，选项名里写原因；没声明的不出现。选定的取不到时图表、行情写明原因，不换成别的来源。
// 选择存在本机服务那边（数据目录的 ashare/routing.json），不在个人偏好里：前端只展示与改。服务没连上、或没装配 A 股时这一节不显示。

const clientFor = (given: AshareRoutingClient | undefined, source: LocalServiceMonitor) => {
  if (given) return given
  const endpoint = source.endpoint()
  return endpoint ? ashareRoutingClient(endpoint) : null
}

export function AshareRoutingPane({
  monitor,
  client: given,
  probe: givenProbe,
  standalone = false,
}: {
  monitor?: LocalServiceMonitor
  /** 测试里换成自己的；不给就按本机服务的地址建。 */
  client?: AshareRoutingClient
  /** 「检测」（#2784）的客户端；测试里换成自己的，不给就按本机服务的地址建。 */
  probe?: SourceProbeClient
  /** 设置 › 数据源里：没连服务、读取中、读不到、没装配 A 股都写一行字，不整节消失。 */
  standalone?: boolean
}) {
  const { t } = useLingui()
  const source = monitor ?? localService
  const service = useLocalService(monitor)
  const up = service.status === 'connected'
  useServiceSources()
  // ashare 的能力声明变了（路由改了、provider 就绪了、配置接的源加减了）就重新取一遍：服务会推新的 SourceInfo。
  const info = serviceSources.infos().find((item) => item.id === 'ashare')
  const [rows, setRows] = useState<RouteRow[] | null>(null)
  // 读矩阵没成的原因（第一次就没读到时 standalone 写出来，带重试）；读到过就留着上次的表。
  const [loadError, setLoadError] = useState<string | null>(null)
  // 「刷新」与「重试」：加一次就重新读（最近一次取数只在读矩阵时带回来，服务不推）。
  const [round, setRound] = useState(0)
  // 读回来的是第几次：跟 round 不一样就是还在读（不在 effect 里同步地设「读取中」）。
  const [settled, setSettled] = useState(-1)
  const loading = settled !== round
  const endpoint = up ? source.endpoint() : null
  // 客户端每次渲染新建也无妨：SourceProbePane 按它的 key（服务地址加接口）判断要不要重新取。
  const probe = givenProbe ?? (endpoint ? sourceProbeClient(endpoint) : null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!up || !info) return
    const client = clientFor(given, source)
    if (!client) return
    let live = true
    void client.get().then((result) => {
      if (!live) return
      setSettled(round)
      if (result.ok) {
        setRows(result.value)
        setLoadError(null)
      }
      // unavailable：服务没有这一族接口，表清掉（连接窗里整节不显示）；别的失败留着上次的表。原因都记下，读完了不再写「正在读」。
      else if (result.error === 'unavailable') {
        setRows(null)
        setLoadError(t`本机服务没有 A 股数据源接口`)
      } else setLoadError(result.error === 'unauthorized' ? t`本机服务不认这个访问口令` : result.message)
    })
    return () => {
      live = false
    }
  }, [up, info, given, source, round, t])

  const client = clientFor(given, source)
  const head = (
    <header className="kc-src-head">
      <h4>{t`A 股数据源`}</h4>
      {standalone && up && info && rows !== null && (
        <Button size="sm" onClick={() => setRound((n) => n + 1)} disabled={loading} aria-busy={loading}>
          <RefreshCw aria-hidden="true" />
          {t`刷新`}
        </Button>
      )}
    </header>
  )
  // 读不到：原因加重试。有旧表时写在表上面，没表时（只在设置里）顶替整节。
  const failed =
    loadError === null ? null : (
      <SourceNote
        text={t`没读到 A 股数据源：${loadError}`}
        tone="error"
        action={
          <Button size="sm" onClick={() => setRound((n) => n + 1)} disabled={loading}>
            {t`重试`}
          </Button>
        }
      />
    )
  if (!up || !info || rows === null || !client) {
    if (!standalone) return null
    const note = !up
      ? t`本机服务没连上：连上以后才能看和改 A 股数据源。`
      : !info
        ? t`本机服务没有装配 A 股数据源（开发入口设了 KATANA_ASHARE=off 时就是这样）。`
        : null
    return (
      <section className="kc-src-section" aria-label={t`A 股数据源`}>
        {head}
        {note !== null ? <SourceNote text={note} /> : (failed ?? <SourceNote text={t`正在读 A 股数据源…`} />)}
      </section>
    )
  }

  const choose = async (row: RouteRow, next: string) => {
    setError(null)
    const result: RoutingResult<RouteRow[]> = await client.select(row.id, next)
    if (result.ok) {
      setRows(result.value)
      setLoadError(null)
    } else setError(result.message || t`没改成`)
  }

  return (
    <section className={standalone ? 'kc-src-section' : 'kc-custom'} aria-label={t`A 股数据源`}>
      {head}
      <p className="k-help">
        {t`A 股的每一种数据可以单独指给自己的数据源，默认都用内置的「A 股公开数据」。选定的数据源取不到时会写明原因，不会换成别的来源；改完以后重新打开图表才生效。「最近一次」是本机服务这次启动以来的。`}
      </p>
      {failed}
      {error !== null && (
        <p className="k-help kc-custom-token is-error" role="alert">
          {error}
        </p>
      )}
      <SourceMatrix label={t`A 股数据源`}>
        {rows.map((row) => {
          const label = translateText(row.label)
          const name = translateText(row.effectiveName)
          const options: (readonly [string, string])[] = [
            ...row.candidates.map((item) => [item.id, translateText(item.name)] as const),
            ...row.pending.map(
              (item) => [item.id, t`${translateText(item.name)}（${translateText(item.reason.text)}）`] as const,
            ),
          ]
          // 默认源永远在（内置没有这项能力时它不在候选里，「恢复默认」靠它）；选定的源既不在候选也不在置灰里（不在了、不再提供这项能力）：
          // 照样显示它，灰着，原因写在右边的状态里。
          if (!options.some(([id]) => id === row.default)) options.push([row.default, translateText(row.defaultName)])
          if (!options.some(([id]) => id === row.effective)) options.push([row.effective, name])
          const disabledOptions = new Set(row.pending.map((item) => item.id))
          if (!row.candidates.some((item) => item.id === row.effective)) disabledOptions.add(row.effective)
          const isDefault = row.effective === row.default
          // 下拉里已经写着来源名：状态只补它背后的上游（内置的写腾讯、东方财富 F10……），选了非默认的加「选定」小标签。
          const upstream = row.effectiveUpstream ? translateText(row.effectiveUpstream) : undefined
          const reason = row.reason ? translateText(row.reason.text) : ''
          const problem = row.usable
            ? undefined
            : isDefault
              ? t`默认的 ${name} 取不到：${reason}`
              : t`选定的 ${name} 取不到：${reason}`
          const last = row.lastFetch
          const nameOf = (id: string) => {
            const found = [...row.candidates, ...row.pending].find((item) => item.id === id)
            return found ? translateText(found.name) : id
          }
          return (
            <SourceRow
              key={row.id}
              name={label}
              code={row.id}
              attrs={{ 'data-capability': row.id, 'data-effective': row.effective }}
              now={upstream}
              tag={isDefault ? undefined : t`选定`}
              problem={problem}
              never={t`还没取过`}
              last={
                last &&
                (last.ok
                  ? { at: last.at, ok: true, ...(last.source === row.effective ? {} : { via: nameOf(last.source) }) }
                  : {
                      at: last.at,
                      ok: false,
                      error: translateText(last.error),
                      ...(last.source === row.effective ? {} : { via: nameOf(last.source) }),
                    })
              }
              pick={
                <Select
                  value={row.effective}
                  label={t`${label} 的数据源`}
                  options={options}
                  disabled={row.candidates.length === 0 && row.effective === row.default}
                  disabledOptions={disabledOptions}
                  onValue={(next) => void choose(row, next)}
                />
              }
            />
          )
        })}
      </SourceMatrix>
      {probe && <SourceProbePane client={probe} />}
    </section>
  )
}
