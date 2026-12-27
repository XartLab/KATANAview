// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef } from '@katanaview/market/catalog'
import { Trans, useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { ChartSpline } from 'lucide-react'
import { useContext, useId, useState } from 'react'
import { SCRIPT_REF, type ScriptCheck } from '../../analysis/script/definition'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import { usePanelHost } from '../kit/host'
import { earlierLayer } from '../kit/script-layer'
import type { PanelInstance } from '../kit/types'
import { PlaceToolContext } from './place-tool'

// Agent 在回复里交的指标脚本（决策记录 0036）：先校验声明，合规的写清画几条、什么颜色，人点「加到图上」才生效（模型输出只是建议）；
// 不合规的列出原因，不给按钮。源码收在可以点开的一行里。
// 加到的是对话所在工作区里的一张图表：只有一张就是它，几张时让人挑。加进去的是一个脚本图层（同图层菜单的 addLayer，走 panelAction），
// 编译和运行在图表那边（脚本 Worker），卡片本身不编译、不跑。
// 「已加到图上」看的是选中的那张图上有没有存着同一份脚本的图层，不靠卡片自己记着。
// 「存为我的脚本」存进个人偏好（#182），以后在指标库的「我的脚本」里加到别的图上；「已存」同样看偏好里有没有这一份。

export function ScriptCard({ source, check }: { source: string; check: ScriptCheck }) {
  const { t } = useLingui()
  const target = useContext(PlaceToolContext)
  const host = usePanelHost()
  const charts = useSelector(host.store, (state) =>
    (state.workspace.workspaces.find((workspace) => workspace.id === target?.workspaceId)?.layout.panes ?? []).flatMap(
      (pane) => pane.widgets.filter((widget) => widget.kind === 'chart'),
    ),
  )
  const [picked, setPicked] = useState<string | null>(null)
  const chart = charts.find((item) => item.id === picked) ?? charts[0] ?? null
  const added = chart?.config.layers.some((layer) => layer.ref === SCRIPT_REF && layer.script === source) ?? false
  const earlier = chart ? earlierLayer(chart.config.layers, SCRIPT_REF, source) : undefined
  const [error, setError] = useState<string | null>(null)
  const saved = useSelector(host.store, (state) =>
    state.prefs.scripts.some((item) => !item.language && item.script === source),
  )
  const title = check.ok ? check.definition.title : t`指标脚本（不合规）`
  const titleId = useId()
  const label = (widget: PanelInstance) =>
    widget.title ?? (widget.symbol ? parseSymbolRef(widget.symbol).code : t`图表（未选品种）`)
  return (
    <section className={`kc-chat-tool${check.ok ? '' : ' is-invalid'}`} role="group" aria-labelledby={titleId}>
      <header className="kc-chat-request-head">
        <ChartSpline aria-hidden="true" />
        <span className="kc-chat-request-kicker">
          <Trans>Agent 给的指标脚本</Trans>
        </span>
      </header>
      <h3 id={titleId} className="kc-chat-request-title">
        {title}
      </h3>
      {check.ok ? (
        <>
          <p className="kc-chat-request-text">
            {check.definition.overlay ? <Trans>叠在主图上，画：</Trans> : <Trans>开一格副图，画：</Trans>}
          </p>
          <ul className="kc-chat-tool-params">
            {check.definition.outputs.map((output, index) => (
              <li key={index}>
                <code>
                  <span className="kc-chat-script-swatch" style={{ background: output.color }} aria-hidden="true" />
                  {output.title} · {output.kind}
                </code>
              </li>
            ))}
          </ul>
          {check.definition.inputs.length > 0 && (
            <>
              <p className="kc-chat-request-text">
                <Trans>参数（加到图上后在图层设置里调）：</Trans>
              </p>
              <ul className="kc-chat-tool-params">
                {check.definition.inputs.map((input) => (
                  <li key={input.key}>
                    <code>
                      {input.title} = {String(input.default)}
                    </code>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      ) : (
        <>
          <p className="kc-chat-request-text">
            <Trans>定义不合规，加不到图上：</Trans>
          </p>
          <ul className="kc-chat-tool-problems">
            {check.problems.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </>
      )}
      <details className="kc-chat-step">
        <summary>
          <span>
            <Trans>脚本</Trans>
          </span>
        </summary>
        <pre>{check.ok ? check.definition.source : source}</pre>
      </details>
      {check.ok && target && (
        <div className="kc-chat-request-actions">
          {charts.length === 0 ? (
            <span className="kc-chat-request-text" role="status">
              <Trans>这个工作区里还没有图表，先开一张图再加。</Trans>
            </span>
          ) : (
            <>
              {charts.length > 1 && (
                <Select
                  label={t`加到哪张图`}
                  value={chart?.id ?? null}
                  options={charts.map((widget) => [widget.id, label(widget)] as const)}
                  onValue={setPicked}
                />
              )}
              <Button
                variant="primary"
                size="sm"
                disabled={added || !chart}
                onClick={() => {
                  if (!chart) return
                  const outcome = host.panelAction(
                    chart.id,
                    earlier
                      ? { type: 'layer', id: earlier.id, script: source }
                      : { type: 'addLayer', ref: SCRIPT_REF, script: source },
                  )
                  setError(outcome.ok ? null : outcome.message)
                }}
              >
                {added ? t`已加到图上` : earlier ? t`更新图上的` : t`加到图上`}
              </Button>
            </>
          )}
          <Button
            size="sm"
            disabled={saved}
            onClick={async () => {
              const outcome = await host.scriptLibraryAction({
                type: 'save',
                name: check.definition.title,
                script: source,
              })
              setError(outcome.ok ? null : outcome.message)
            }}
          >
            {saved ? t`已存进我的脚本` : t`存为我的脚本`}
          </Button>
          {error && (
            <span className="kc-chat-tool-error" role="alert">
              {error}
            </span>
          )}
        </div>
      )}
    </section>
  )
}
