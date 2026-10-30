// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { datasetName } from '../connections/dataset-names'
import { useServiceSources } from '../connections/data-sources'
import { datasetCandidates, datasetProvider } from '../connections/sources'
import { serviceSources } from '../connections/service-sources'
import { Select } from '../ui/Select'
import type { ConsoleController } from '../workspace/store'

// 「连接 › 行情数据源」里的「数据集来源」（#450 第 5 步）：同一个标准数据集有不止一个连接提供时（内置的 A 股公开数据、按配置接的……），
// 在这里选用哪一个。默认「自动」：服务顺序里第一个能取的。选定了就只用那一个，它取不到时用到它的工具停在空态写明原因，不悄悄换来源。
// 只列有得选的数据集（两个以上来源，或存着一个选择）；没有就不显示。选择存在个人偏好里（controller.setDatasetSource）。

const AUTO = 'auto'

export function DatasetSourcesPane({
  controller,
  connections,
}: {
  controller: ConsoleController
  connections: readonly string[]
}) {
  const { t, i18n } = useLingui()
  const choices = useSelector(controller.store, (state) => state.prefs.datasetSources)
  useServiceSources()
  const ids = [...new Set(serviceSources.infos().flatMap((info) => info.datasets?.map((spec) => spec.id) ?? []))]
  const rows = ids
    .map((id) => ({ id, candidates: datasetCandidates(id, connections) }))
    .filter((row) => row.candidates.length > 1 || choices[row.id] !== undefined)
  if (rows.length === 0) return null
  return (
    <section className="kc-custom" aria-label={t`数据集来源`}>
      <header className="kc-custom-head">
        <h4>{t`数据集来源`}</h4>
      </header>
      <p className="k-help">
        {t`同一个数据集有几个来源时选用哪一个。「自动」用第一个能取的；选定了就只用它，它取不到时不会换成别的来源。`}
      </p>
      <div className="kc-dataset-sources" role="table" aria-label={t`数据集来源`}>
        {rows.map(({ id, candidates }) => {
          const chosen = choices[id]
          const used = datasetProvider(id, connections, choices)
          const usedName = candidates.find((item) => item.source === used?.source)?.name
          const options: (readonly [string, string])[] = [
            [AUTO, t`自动`],
            ...candidates.map((item) => [item.source, item.usable ? item.name : t`${item.name}（没连上）`] as const),
          ]
          if (chosen && !candidates.some((item) => item.source === chosen))
            options.push([chosen, t`${chosen.slice('service:'.length)}（不在了）`])
          return (
            <div role="row" className="kc-dataset-source" key={id}>
              <span role="cell" className="kc-custom-name">
                <b>{datasetName(i18n, id, candidates[0]?.spec.name)}</b>
                <small>{id}</small>
              </span>
              <span role="cell">
                <Select
                  value={chosen ?? AUTO}
                  label={t`${id} 的来源`}
                  options={options}
                  onValue={(next) => controller.setDatasetSource(id, next === AUTO ? null : next)}
                />
              </span>
              <span role="cell" className={used || !chosen ? 'kc-custom-token' : 'kc-custom-token is-error'}>
                {used ? t`现在用：${usedName ?? used.source}` : chosen ? t`选定的来源取不到` : t`没有连上的来源`}
              </span>
            </div>
          )
        })}
      </div>
    </section>
  )
}
