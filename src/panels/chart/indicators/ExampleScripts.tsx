// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { Plus } from 'lucide-react'
import { Led } from '../../../ui/Led'
import type { ExampleScript } from '../../../analysis/script/examples'
import { LABELS } from '../../../analysis/script/strategy-labels'
import { pointerPick } from '../../../ui/hover-props'

// 指标库的「示例」（M3，#1993）：内置的示例脚本，K 线形态做成指标而不是固定的策略菜单。一点加到图上；
// 加上去的就是普通的脚本图层，可以改、可以存成「我的脚本」。行的样子跟「我的脚本」同一套。

export function ExampleScripts({
  title: heading,
  examples,
  active,
  onChart,
  onActive,
  onAdd,
}: {
  title?: string
  examples: readonly ExampleScript[]
  active: number
  /** 每个示例在这张图上有几个。 */
  onChart: (example: ExampleScript) => number
  onActive: (index: number) => void
  onAdd: (example: ExampleScript) => void
}) {
  const { t, i18n } = useLingui()
  const title = heading ?? t`示例`
  return (
    <>
      <div className="k-label kc-ib-head">
        {title}
        <span>{examples.length}</span>
      </div>
      <div role="listbox" aria-label={title}>
        {examples.map((example, index) => {
          const name = i18n._(LABELS[example.id].name)
          const count = onChart(example)
          return (
            <div
              key={example.id}
              role="option"
              aria-selected={index === active}
              aria-label={name}
              className="kc-ib-row kc-ib-row-plain"
              {...pointerPick(() => onActive(index))}
              onClick={() => onAdd(example)}
            >
              <span className="kc-ib-main">
                <b>
                  {name}
                  {count > 0 && (
                    <span className="kc-ib-on">
                      <Led state="on" label={t`已在图上`} />
                      <Trans>图上 {count}</Trans>
                    </span>
                  )}
                </b>
                <span className="kc-ib-meta">{i18n._(LABELS[example.id].note)}</span>
              </span>
              <span className="kc-ib-side kc-ib-script-side">
                {index === active && (
                  <span className="kc-ib-add">
                    <Plus />
                    <Trans>添加</Trans>
                  </span>
                )}
              </span>
            </div>
          )
        })}
      </div>
    </>
  )
}
