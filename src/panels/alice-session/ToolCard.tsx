// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Blocks } from 'lucide-react'
import { useContext, useId, useMemo, useState } from 'react'
import type { DefinitionCheck } from '../../analysis/definition'
import { agentParams, usedFunctions } from '../../analysis/reply-tools'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'
import { PlaceToolContext } from './place-tool'
import { nodeOf } from '../kit/whiteboard-model'
import { renderProblem } from '../../i18n/problem'

// Agent 在回复里交的分析工具（#182、决策记录 0011）：先校验，合规的写清它用了哪些平台函数、哪些参数是 Agent 给的，
// 人点按钮才生效（模型输出只是建议）；不合规的列出原因，不给按钮。定义原文收在可以点开的一行里。三个去处（#2404）：
// 「打开」呈现出来看（呈现区里替换当前呈现，没有呈现区就开浮窗，看完可以后退或关掉）；「钉住」直接成为对话旁边的普通分析面板，数在那里由平台函数现算；
// 「放到白板」放进当前呈现中的白板，没有就放进这段对话最近用过的，再没有就新建一块。卡片本身不取数、不画数。
// 「已钉住」看的是对话所在的工作区里有没有存着这份定义的分析组件面板：钉住以后对话面板的格子被切开、卡片会重画，不能只靠自己记着。

export function ToolCard({ source, check }: { source: string; check: DefinitionCheck }) {
  const { t, i18n } = useLingui()
  const target = useContext(PlaceToolContext)
  const host = usePanelHost()
  const json = useMemo(() => (check.ok ? JSON.stringify(check.definition) : ''), [check])
  const inWorkspace = useSelector(host.store, (state) =>
    state.workspace.workspaces.some(
      (workspace) =>
        workspace.id === target?.workspaceId &&
        workspace.layout.panes.some((pane) =>
          pane.widgets.some(
            (widget) => widget.kind === 'analysis' && !widget.presented && widget.config.settings.definition === json,
          ),
        ),
    ),
  )
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const placed = inWorkspace || result?.ok === true
  // 「已放到白板」看白板文档里有没有这份定义的卡片节点，不靠卡片自己记着（同「已钉住」）。
  const onBoard = useSelector(host.store, (state) =>
    state.prefs.whiteboards.some((doc) =>
      doc.board.elements.some((element) => {
        const node = nodeOf(element)
        return node?.kind === 'card' && node.definition === json
      }),
    ),
  )
  const [openResult, setOpenResult] = useState<string | null>(null)
  const [pinResult, setPinResult] = useState<{ ok: boolean; text: string } | null>(null)
  const pinned = onBoard || pinResult?.ok === true
  const title = check.ok ? check.definition.title : t`分析工具（不合规）`
  const titleId = useId()
  return (
    <section className={`kc-chat-tool${check.ok ? '' : ' is-invalid'}`} role="group" aria-labelledby={titleId}>
      <header className="kc-chat-request-head">
        <Blocks aria-hidden="true" />
        <span className="kc-chat-request-kicker">
          <Trans>Agent 给的分析工具</Trans>
        </span>
      </header>
      <h3 id={titleId} className="kc-chat-request-title">
        {title}
      </h3>
      {check.ok ? (
        <Summary definition={check.definition} />
      ) : (
        <>
          <p className="kc-chat-request-text">
            <Trans>定义不合规，打不开也放不进工作区：</Trans>
          </p>
          <ul className="kc-chat-tool-problems">
            {check.problems.map((problem) => {
              const text = renderProblem(problem, i18n)
              return <li key={text}>{text}</li>
            })}
          </ul>
        </>
      )}
      <details className="kc-chat-step">
        <summary>
          <span>
            <Trans>定义</Trans>
          </span>
        </summary>
        <pre>{source}</pre>
      </details>
      {check.ok && target && (
        <div className="kc-chat-request-actions">
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              const outcome = target.open(json)
              setOpenResult(outcome.ok ? null : outcome.message)
            }}
          >
            {t`打开`}
          </Button>
          <Button
            size="sm"
            disabled={placed}
            onClick={() => {
              const outcome = target.place(json)
              setResult(outcome.ok ? { ok: true, text: t`已钉住` } : { ok: false, text: outcome.message })
            }}
          >
            {placed ? t`已钉住` : t`钉住`}
          </Button>
          <Button
            size="sm"
            disabled={pinned}
            onClick={() => {
              const outcome = target.pin(json, check.definition.title)
              setPinResult(outcome.ok ? { ok: true, text: t`已放到白板` } : { ok: false, text: outcome.message })
            }}
          >
            {pinned ? t`已放到白板` : t`放到白板`}
          </Button>
          {[openResult, pinResult && !pinResult.ok ? pinResult.text : null, result && !result.ok ? result.text : null]
            .filter((text): text is string => text !== null)
            .map((text) => (
              <span key={text} className="kc-chat-tool-error" role="alert">
                {text}
              </span>
            ))}
        </div>
      )}
    </section>
  )
}

function Summary({ definition }: { definition: Extract<DefinitionCheck, { ok: true }>['definition'] }) {
  const { t } = useLingui()
  const functions = usedFunctions(definition)
  const params = agentParams(definition)
  const count = definition.components.length
  const names = functions.join(t({ message: '、', context: '清单分隔符' }))
  return (
    <>
      <p className="kc-chat-request-text">
        {functions.length > 0 ? t`${count} 个组件，数来自平台函数 ${names}` : t`${count} 个组件，没有用平台函数`}
      </p>
      {params.length > 0 && (
        <>
          <p className="kc-chat-request-text">
            <Trans>Agent 给的参数：</Trans>
          </p>
          <ul className="kc-chat-tool-params">
            {params.map((param) => (
              <li key={`${param.call}.${param.arg}=${param.value}`}>
                <code>
                  {param.call}.{param.arg} = {param.value}
                </code>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}
