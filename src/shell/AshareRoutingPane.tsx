// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useState } from 'react'
import {
  ashareRoutingClient,
  type AshareRoutingClient,
  type RouteRow,
  type RoutingResult,
} from '../connections/ashare-routing'
import { useServiceSources } from '../connections/data-sources'
import { localService, type LocalServiceMonitor } from '../connections/local-service'
import { serviceSources } from '../connections/service-sources'
import { sourceProbeClient, type SourceProbeClient } from '../connections/source-probe'
import { translateText } from '../i18n/translate-message'
import { Select } from '../ui/Select'
import { useLocalService } from './LocalServiceStatus'
import { SourceProbePane } from './SourceProbePane'

// 「连接 › A 股数据源」（#1614，父规格 #1613）：A 股的每一种数据（品种目录、日K、复权因子、实时行情、分钟K、五档盘口）单独选用哪个数据源，
// 一行一个能力：能力名、下拉选源、状态（现在用谁，不能用时写原因）。照 TSP 设置页的能力路由卡片（shy3130/tick-stock-panel，MIT，2026-11-06 读其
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
}: {
  monitor?: LocalServiceMonitor
  /** 测试里换成自己的；不给就按本机服务的地址建。 */
  client?: AshareRoutingClient
  /** 「检测」（#2784）的客户端；测试里换成自己的，不给就按本机服务的地址建。 */
  probe?: SourceProbeClient
}) {
  const { t } = useLingui()
  const source = monitor ?? localService
  const service = useLocalService(monitor)
  const up = service.status === 'connected'
  useServiceSources()
  // ashare 的能力声明变了（路由改了、provider 就绪了、配置接的源加减了）就重新取一遍：服务会推新的 SourceInfo。
  const info = serviceSources.infos().find((item) => item.id === 'ashare')
  const [rows, setRows] = useState<RouteRow[] | null>(null)
  const endpoint = up ? source.endpoint() : null
  const probe = useMemo(
    () => givenProbe ?? (endpoint ? sourceProbeClient(endpoint) : null),
    // 地址与 token 变了才换客户端（服务重启）：endpoint 每次是新对象，不按它比。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [givenProbe, endpoint?.url, endpoint?.token],
  )
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!up || !info) return
    const client = clientFor(given, source)
    if (!client) return
    let live = true
    void client.get().then((result) => {
      if (!live) return
      if (result.ok) setRows(result.value)
      // unavailable：服务没有这一族接口，这一节就不显示；别的失败留着上次的表。
      else if (result.error === 'unavailable') setRows(null)
    })
    return () => {
      live = false
    }
  }, [up, info, given, source])

  if (!up || !info || rows === null) return null
  const client = clientFor(given, source)
  if (!client) return null

  const choose = async (row: RouteRow, next: string) => {
    setError(null)
    const result: RoutingResult<RouteRow[]> = await client.select(row.id, next)
    if (result.ok) setRows(result.value)
    else setError(result.message || t`没改成`)
  }

  return (
    <section className="kc-custom" aria-label={t`A 股数据源`}>
      <header className="kc-custom-head">
        <h4>{t`A 股数据源`}</h4>
      </header>
      <p className="k-help">
        {t`A 股的每一种数据可以单独指给自己的数据源，默认都用内置的「A 股公开数据」。选定的数据源取不到时会写明原因，不会换成别的来源；改完以后重新打开图表才生效。`}
      </p>
      {error !== null && (
        <p className="k-help kc-custom-token is-error" role="alert">
          {error}
        </p>
      )}
      <div className="kc-dataset-sources" role="table" aria-label={t`A 股数据源`}>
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
          const status = row.usable
            ? t`${label} ← ${name}`
            : t`${label} ← ${name}（不能用：${row.reason ? translateText(row.reason.text) : ''}）`
          return (
            <div role="row" className="kc-dataset-source" key={row.id} data-capability={row.id}>
              <span role="cell" className="kc-custom-name">
                <b>{label}</b>
                <small>{row.id}</small>
              </span>
              <span role="cell">
                <Select
                  value={row.effective}
                  label={t`${label} 的数据源`}
                  options={options}
                  disabled={row.candidates.length === 0 && row.effective === row.default}
                  disabledOptions={disabledOptions}
                  onValue={(next) => void choose(row, next)}
                />
              </span>
              <span
                role="cell"
                className={row.usable ? 'kc-custom-token' : 'kc-custom-token is-error'}
                title={status}
                data-usable={row.usable}
              >
                {status}
              </span>
            </div>
          )
        })}
      </div>
      {probe && <SourceProbePane client={probe} />}
    </section>
  )
}
