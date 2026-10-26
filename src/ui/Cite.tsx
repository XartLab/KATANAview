// SPDX-License-Identifier: AGPL-3.0-only
import { Popover } from '@base-ui/react/popover'
import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { formatDateTime } from '../time/format'
import { useDisplayZone } from '../time/use-display-zone'
import { Button } from './Button'
import { Lcd } from './Lcd'
import { Led } from './Led'

// 来源角标（#1069、规格 #1067 第二节）：数或结论句旁边的一枚小药丸，写来源名；点开看数据集、数据时点、字段，一键翻回原表。
// 尺寸与信息结构参照 Kobra（kobra.systems/components/inline-citations，商业组件库，2026-10-26 实测：药丸 20px 高、11px 字、
// 全圆角，点开的弹层写来源名与修订日期）；只用量过的数，不用它的代码与样式表。皮肤是我们的：点阵标签字、LCD 窗、StatusLED。
// - 不存、不开任何 URL（0011）：external 只有标题与出处文字。
// - official 之类由调用方算好传进来：ui 不认识数据集与连接（分层）。

export type Source = {
  /** dataset 是平台的数据集；function 是平台函数算出来的；external 是 Agent 引的外部文字（新闻、网页），常驻区分。 */
  kind: 'dataset' | 'function' | 'external'
  id: string
  name: string
  provider?: string
  /** 是不是官方接口；dataset 才有：官方绿灯，非官方琥珀灯。 */
  official?: boolean
  /** 数据描述的是哪一刻（毫秒 epoch）。 */
  asOf?: number
  /** 什么时候拿得到（毫秒 epoch）。 */
  availableAt?: number
  fields?: readonly string[]
  /** 弹层里的一句补充（如备用来源的口径差、脚注不带时点）。 */
  note?: string
}

/** 弹层里字段列表最多列几个：数据集有几十个字段，全列是一堵墙；多的写「等 N 个」。 */
const MAX_FIELDS = 12

export function Cite<S extends Source>({ sources, onOpen }: { sources: readonly S[]; onOpen?: (source: S) => void }) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  if (sources.length === 0) return null
  const first = sources[0]
  const more = sources.length - 1
  const label = sources.map((source) => source.name).join(t({ message: '、', context: '清单分隔符' }))
  const external = sources.every((source) => source.kind === 'external')
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className={`k-cite${external ? ' is-external' : ''}`}
        aria-label={external ? t`外部来源：${label}` : t`来源：${label}`}
      >
        <CiteMark source={first} />
        <span className="k-cite-name">{first.name}</span>
        {more > 0 && <span className="k-cite-more">{`+${more}`}</span>}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="kc-menu-positioner" side="bottom" align="start" sideOffset={4}>
          <Popover.Popup className="k-pop k-cite-pop" aria-label={label}>
            <CitePanel
              sources={sources}
              onOpen={
                onOpen &&
                ((source: S) => {
                  setOpen(false)
                  onOpen(source)
                })
              }
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

/** 药丸前面的标：dataset 一盏灯（官方绿、非官方琥珀），external 是「外」字点阵标，function 没有标。 */
function CiteMark({ source }: { source: Source }) {
  const { t } = useLingui()
  if (source.kind === 'external')
    return (
      <span className="k-cite-ext" role="img" aria-label={t`外部来源`}>
        {t({ message: '外', context: '外部来源的点阵标，一个字' })}
      </span>
    )
  if (source.kind !== 'dataset') return null
  return <Led small state={source.official ? 'ok' : 'warn'} label={source.official ? t`官方` : t`非官方`} />
}

/** 弹层的内容（LCD 窗皮肤）：一个来源一节。单独导出给测试用：弹层关着时不进文档。 */
export function CitePanel<S extends Source>({
  sources,
  onOpen,
}: {
  sources: readonly S[]
  onOpen?: (source: S) => void
}) {
  return (
    <div className="k-cite-panel">
      {sources.map((source) => (
        <SourceSection key={`${source.kind}:${source.id}`} source={source} onOpen={onOpen} />
      ))}
    </div>
  )
}

function SourceSection<S extends Source>({ source, onOpen }: { source: S; onOpen?: (source: S) => void }) {
  const { t } = useLingui()
  // 时间按全局显示时区写：时区改了弹层跟着重画。
  const zone = useDisplayZone()
  const fields = source.fields ?? []
  const shown = fields.slice(0, MAX_FIELDS)
  const rest = fields.length - shown.length
  return (
    <section className="k-cite-source">
      <h4 className="k-cite-title">
        <span className="k-cite-title-name">{source.name}</span>
        {source.provider && <span className="k-cite-provider">{source.provider}</span>}
        {source.kind === 'dataset' && (
          <span className="k-cite-official">
            <Led small state={source.official ? 'ok' : 'warn'} label={source.official ? t`官方` : t`非官方`} />
            {source.official ? t`官方` : t`非官方`}
          </span>
        )}
        {source.kind === 'external' && <span className="k-cite-official is-external">{t`外部文字`}</span>}
      </h4>
      {source.kind === 'external' && (
        <p className="k-cite-note">
          <Trans>Agent 引的外部文字，不是平台数据，没有核对过。</Trans>
        </p>
      )}
      {source.asOf !== undefined && <Lcd inline label={t`数据时点`} value={formatDateTime(source.asOf, zone)} />}
      {source.availableAt !== undefined && (
        <Lcd inline label={t`可得时点`} value={formatDateTime(source.availableAt, zone)} />
      )}
      {shown.length > 0 && (
        <div className="k-cite-fields">
          <span className="k-cite-fields-label">
            <Trans>字段</Trans>
          </span>
          <ul>
            {shown.map((name) => (
              <li key={name}>{name}</li>
            ))}
            {rest > 0 && <li className="is-rest">{t`等 ${rest} 个`}</li>}
          </ul>
        </div>
      )}
      {source.note && <p className="k-cite-note">{source.note}</p>}
      {onOpen && source.kind === 'dataset' && (
        <div className="k-cite-actions">
          <Button size="sm" onClick={() => onOpen(source)}>
            <Trans>打开原表</Trans>
          </Button>
        </div>
      )}
    </section>
  )
}
