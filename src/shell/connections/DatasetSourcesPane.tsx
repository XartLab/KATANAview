// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState, useSyncExternalStore } from 'react'
import '../../styles/data-sources.css'
import {
  datasetFetchesVersion,
  lastDatasetFetch,
  subscribeDatasetFetches,
} from '../../connections/sources/dataset-fetches'
import { datasetName } from '../../connections/sources/dataset-names'
import { useServiceSources } from '../../connections/sources/data-sources'
import { datasetCandidates, datasetProvider } from '../../connections/sources/sources'
import { serviceSources } from '../../connections/sources/service-sources'
import { translateText } from '../../i18n/translate-message'
import { providerName } from '../../panels/kit/symbol/provider-name'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import type { ConsoleController } from '../../workspace/store'
import { useLocalService } from './LocalServiceStatus'
import { SourceMatrix, SourceNote, SourceRow } from './SourceRow'

// 「数据集来源」（#450 第 5 步）：同一个标准数据集有不止一个连接提供时（内置的 A 股公开数据、按配置接的……），
// 在这里选用哪一个。默认「自动」：服务顺序里第一个能取的。选定了就只用那一个，它取不到时用到它的工具停在空态写明原因，不悄悄换来源。
// 选择存在个人偏好里（controller.setDatasetSource）。每行写现在用的是谁（「自动 · 现在用 东方财富」）和这个页面里最近一次取表成没成（#3021）。
// 同一个组件画在两处（#3021）：
// - 「连接」窗：折叠在连接列表下面，标题「高级：数据来源优先级」，只列有得选的（两个以上现在能取的来源，或存着一个选择）；没有就不显示（#1649）。
// - 「设置 › 数据源」（standalone）：不折叠；先列有得选的，其余只有一个来源的点「显示全部」再列；没连服务、还没有数据集都写一行字。

const AUTO = 'auto'

export function DatasetSourcesPane({
  controller,
  connections,
  standalone = false,
}: {
  controller: ConsoleController
  connections: readonly string[]
  standalone?: boolean
}) {
  const { t, i18n } = useLingui()
  const choices = useSelector(controller.store, (state) => state.prefs.datasetSources)
  useServiceSources()
  useSyncExternalStore(subscribeDatasetFetches, datasetFetchesVersion, datasetFetchesVersion)
  const service = useLocalService()
  const [all, setAll] = useState(false)
  const ids = [...new Set(serviceSources.infos().flatMap((info) => info.datasets?.map((spec) => spec.id) ?? []))]
  const listed = ids.map((id) => ({ id, candidates: datasetCandidates(id, connections) }))
  const choosable = (row: (typeof listed)[number]) =>
    row.candidates.filter((item) => item.usable).length > 1 || choices[row.id] !== undefined
  const rows = standalone && all ? listed : listed.filter(choosable)
  const hidden = listed.length - listed.filter(choosable).length

  const help = t`同一个数据集有几个来源时选用哪一个。「自动」用第一个能取的；选定了就只用它，它取不到时不会换成别的来源。`
  if (!standalone && rows.length === 0) return null
  if (standalone && listed.length === 0)
    return (
      <section className="kc-src-section" aria-label={t`数据集来源`}>
        <header className="kc-src-head">
          <h4>{t`数据集来源`}</h4>
        </header>
        <SourceNote
          text={
            service.status === 'connected'
              ? t`还没有能取的数据集：连上「A 股公开数据」或按配置接一个数据源以后，这里一行一个数据集。`
              : t`本机服务没连上：连上以后才能看和选数据集的来源。`
          }
        />
      </section>
    )

  const matrix = (
    <SourceMatrix label={t`数据来源优先级`}>
      {rows.map(({ id, candidates }) => {
        const title = datasetName(i18n, id, candidates[0]?.spec.name)
        const chosen = choices[id]
        const used = datasetProvider(id, connections, choices)
        const nameOf = (source: string) =>
          candidates.find((item) => item.source === source)?.name ?? source.slice('service:'.length)
        const options: (readonly [string, string])[] = [
          [AUTO, t`自动`],
          ...candidates.map((item) => [item.source, item.usable ? item.name : t`${item.name}（没连上）`] as const),
        ]
        const gone = chosen !== undefined && !candidates.some((item) => item.source === chosen)
        if (gone) options.push([chosen, t`${chosen.slice('service:'.length)}（不在了）`])
        // 选定的来源下拉里已经写着：只挂「选定」小标签；自动时下拉只写「自动」，才写现在用谁。
        const now = used && !chosen ? t`自动 · 现在用 ${nameOf(used.source)}` : undefined
        const problem =
          used || !chosen
            ? undefined
            : gone
              ? t`选定的 ${nameOf(chosen)} 不在了，取不到`
              : t`选定的 ${nameOf(chosen)} 没连上，取不到`
        const last = lastDatasetFetch(id)
        const via = last && last.source !== used?.source ? { via: nameOf(last.source) } : {}
        return (
          <SourceRow
            key={id}
            name={title}
            code={standalone ? id : undefined}
            attrs={{ 'data-dataset': id, 'data-effective': used?.source ?? '' }}
            now={now ?? (chosen ? undefined : t`自动 · 没有连上的来源`)}
            tag={chosen && used ? t`选定` : undefined}
            problem={problem}
            idle={!used && !chosen}
            never={t`还没取过`}
            last={
              last &&
              (last.ok
                ? { at: last.at, ok: true, from: providerName(i18n, last.provider), ...via }
                : { at: last.at, ok: false, error: translateText(last.error), ...via })
            }
            pick={
              <Select
                value={chosen ?? AUTO}
                label={t`${title} 的来源`}
                options={options}
                onValue={(next) => controller.setDatasetSource(id, next === AUTO ? null : next)}
              />
            }
          />
        )
      })}
    </SourceMatrix>
  )

  if (!standalone)
    return (
      <details className="kc-custom kc-dataset-fold">
        <summary>{t`高级：数据来源优先级`}</summary>
        <p className="k-help">{help}</p>
        {matrix}
      </details>
    )
  return (
    <section className="kc-src-section" aria-label={t`数据集来源`}>
      <header className="kc-src-head">
        <h4>{t`数据集来源`}</h4>
      </header>
      <p className="k-help">{help}</p>
      {rows.length === 0 ? <SourceNote text={t`现在每个数据集都只有一个来源，没有要选的。`} /> : matrix}
      {hidden > 0 && (
        <Button size="sm" variant="ghost" className="kc-src-more" onClick={() => setAll((value) => !value)}>
          {all ? t`只列有得选的` : t`显示全部（另有 ${hidden} 个只有一个来源）`}
        </Button>
      )}
    </section>
  )
}
