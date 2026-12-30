// SPDX-License-Identifier: AGPL-3.0-only
import { Popover, PopoverContent, PopoverTrigger } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { Info, TriangleAlert } from 'lucide-react'
import type { FetchFreshness } from '../../analysis/fetching'
import { datasetName } from '../../connections/sources/dataset-names'
import { renderProblem } from '../../i18n/problem'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { providerName } from '../kit/symbol/provider-name'
import { sourceTrouble, tileSources } from './tile-source'

/** 格头的 ⓘ：点开写这一格怎么算的、数据从哪来；取数失败、用了备用来源时换成警示的图标加两三个字，本来就没有、表不全时只换颜色。 */
export function TileInfo({ name, note, queries }: { name: string; note: string; queries: readonly FetchFreshness[] }) {
  const { t, i18n } = useLingui()
  const zone = useDisplayZone()
  const sources = tileSources(queries)
  if (!note && sources.length === 0) return null
  const trouble = sourceTrouble(sources)
  const warning = {
    error: t`没取到`,
    fallback: t`备用来源`,
    absent: t`部分数据不提供`,
    incomplete: t`数据不全`,
  }
  return (
    <Popover>
      <PopoverTrigger
        className="kc-board-info"
        data-trouble={trouble ?? undefined}
        aria-label={trouble ? t`「${name}」的说明：${warning[trouble]}` : t`「${name}」的说明`}
      >
        {trouble === 'error' || trouble === 'fallback' ? (
          <TriangleAlert aria-hidden="true" />
        ) : (
          <Info aria-hidden="true" />
        )}
        {trouble === 'error' || trouble === 'fallback' ? <span>{warning[trouble]}</span> : null}
      </PopoverTrigger>
      <PopoverContent
        appearance={{ variant: 'menu' }}
        side="bottom"
        align="start"
        sideOffset={4}
        className="kc-board-info-pop"
        aria-label={t`「${name}」的说明`}
      >
        {note ? note.split('\n').map((line) => <p key={line}>{line}</p>) : null}
        {sources.length > 0 ? (
          <ul>
            {sources.map((source) => {
              const provider = source.provider ? providerName(i18n, source.provider) : t`还没取到`
              return (
                <li key={source.dataset ?? source.name}>
                  <b>{source.dataset ? datasetName(i18n, source.dataset, source.name) : source.name}</b>
                  <span>
                    {[
                      provider,
                      source.seconds === null ? t`只取一次` : t`${source.seconds} 秒刷新`,
                      source.official === null ? null : source.official ? t`官方接口` : t`公开网页接口`,
                      source.lastSuccessAt === null ? null : t`${formatDateTime(source.lastSuccessAt, zone)} 取到`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  {source.error ? (
                    <em>
                      {source.absent
                        ? renderProblem(source.error, i18n)
                        : t`没取到：${renderProblem(source.error, i18n)}`}
                    </em>
                  ) : null}
                  {source.fallback !== null ? <em>{t`用的是备用来源：${source.fallback}`}</em> : null}
                  {source.incomplete ? <em>{t`数据不全：${source.incomplete}`}</em> : null}
                </li>
              )
            })}
          </ul>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
