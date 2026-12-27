// SPDX-License-Identifier: AGPL-3.0-only
import type { PineDiagnostic, PineInput, PineResult } from '@katanaview/pine-wasm'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useRef, useState } from 'react'
import { pineSymbol, runPine } from '../../analysis/pine/client'
import { declaresStrategy } from '../../analysis/pine/declaration'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import { inputClass, TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import { earlierLayer } from '../kit/script-layer'
import type { PanelContext } from '../kit/types'
import { applyEdits, diagnosticRange, lineColumn } from './editor-model'
import '../../styles/editor.css'

// 脚本编辑器（#2151 第 3 步）：写 Pine 脚本，边写边在 Worker 里的引擎上检查（诊断、声明的参数），可以加到图上；
// 光标在名字上时 F12 跳到它的定义、F2 改名（引擎的符号表验过，撞名的不给改）。脚本存在面板设置里，随工作区存。
// 编辑区用原生多行文本框（没有语法高亮：另引一个编辑器库太重，先不做）。

const PINE_REF = 'pine'

/** 检查是 Worker 里编译一遍（不带 K 线）；停手这么久才查，免得每个键都发（起步值，待定：只为合并连续敲键）。 */
const CHECK_DELAY = 400

type Check = { source: string; result: PineResult | null; error: string | null }

const inputLabel = (input: PineInput) => input.title ?? input.id

export function EditorBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const stored = typeof ctx.settings.source === 'string' ? ctx.settings.source : ''
  const [text, setText] = useState(stored)
  const [check, setCheck] = useState<Check | null>(null)
  const [renaming, setRenaming] = useState<{ name: string; value: string } | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)

  // 面板设置从外面变了（撤销、Agent 改）：跟着变。自己敲出来的值落到设置里以后回来是同一个值，不触发。
  const [seen, setSeen] = useState(stored)
  if (stored !== seen) {
    setSeen(stored)
    if (stored !== text) setText(stored)
  }

  // 停手后存进面板设置（走 panelAction，同界面与 window.katana 共用的入口），再查。
  useEffect(() => {
    if (text === stored) return
    const timer = setTimeout(() => ctx.dispatch({ type: 'set', key: 'source', value: text }), CHECK_DELAY)
    return () => clearTimeout(timer)
  }, [text, stored, ctx])

  useEffect(() => {
    if (text.trim() === '') return
    let live = true
    const timer = setTimeout(() => {
      void runPine({
        source: text,
        bars: new Float64Array(0),
        intervalMs: 60_000,
        ticker: '',
        tick: 0.01,
        inputs: {},
      }).then((outcome) => {
        if (live)
          setCheck({
            source: text,
            result: outcome.ok ? outcome.result : null,
            error: outcome.ok ? null : outcome.error,
          })
      })
    }, CHECK_DELAY)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [text])

  const charts = useSelector(host.store, (state) =>
    (state.workspace.workspaces.find((workspace) => workspace.id === ctx.workspaceId)?.layout.panes ?? []).flatMap(
      (pane) => pane.widgets.filter((widget) => widget.kind === 'chart'),
    ),
  )
  const linked = typeof ctx.settings.layer === 'string' ? ctx.settings.layer : ''
  const chart =
    charts.find((item) => item.id === picked) ??
    charts.find((item) => item.config.layers.some((layer) => layer.id === linked)) ??
    charts[0] ??
    null
  const onChart = chart && earlierLayer(chart.config.layers, PINE_REF, text, linked)

  const fresh = check !== null && check.source === text ? check : null
  const failed = fresh?.result && !fresh.result.ok ? fresh.result : null
  const ok = fresh?.result?.ok ? fresh.result : null
  const diagnostics: PineDiagnostic[] = [...(failed?.diagnostics ?? []), ...(ok?.warnings ?? [])]
  const blocked = text.trim() === '' || fresh === null || failed !== null || fresh.error !== null

  const add = () => {
    if (!chart) return
    const outcome = host.panelAction(chart.id, { type: 'addLayer', ref: PINE_REF, script: text })
    setNote(outcome.ok ? t`已加到图上` : outcome.message)
    if (outcome.ok && outcome.id) ctx.dispatch({ type: 'set', key: 'layer', value: outcome.id })
  }
  /** 换掉图上那一层，参数留着；是策略的，回测面板拿上一次的对照。 */
  const update = (id: string) => {
    if (!chart || !onChart) return
    if (onChart.script === text) return setNote(t`图上就是这份`)
    const outcome = host.panelAction(chart.id, { type: 'layer', id, script: text })
    if (!outcome.ok) return setNote(outcome.message)
    ctx.dispatch({ type: 'set', key: 'layer', value: id })
    setNote(declaresStrategy(text) ? t`图上的换成这份了。回测面板里能跟上一次比，也能切回去` : t`图上的换成这份了`)
  }

  const select = (from: number, to: number) => {
    const element = area.current
    if (!element) return
    element.focus()
    element.setSelectionRange(from, to)
  }

  async function goToDefinition() {
    const element = area.current
    if (!element) return
    const outcome = await pineSymbol({ source: text, offset: element.selectionStart })
    if (!outcome.ok || !outcome.symbol.found) return setNote(t`光标不在一个名字上`)
    const { symbol } = outcome
    if (symbol.definition === null) return setNote(t`这就是 ${symbol.name} 的定义`)
    setNote(null)
    select(symbol.definition[0], symbol.definition[1])
  }

  async function startRename() {
    const element = area.current
    if (!element) return
    const outcome = await pineSymbol({ source: text, offset: element.selectionStart })
    if (!outcome.ok || !outcome.symbol.found) return setNote(t`光标不在一个名字上`)
    setNote(null)
    setRenaming({ name: outcome.symbol.name, value: outcome.symbol.name })
  }

  async function confirmRename() {
    const element = area.current
    if (!element || !renaming) return
    const outcome = await pineSymbol({ source: text, offset: element.selectionStart, newName: renaming.value })
    if (!outcome.ok || !outcome.symbol.found || !outcome.symbol.rename) return setNote(t`改不了名`)
    const { rename } = outcome.symbol
    if (!rename.ok) {
      setNote(rename.reason === 'conflict' ? t`这个名字会跟别的名字混，换一个` : t`不是合法的名字：${rename.message}`)
      return
    }
    setText(applyEdits(text, rename.edits))
    setRenaming(null)
    setNote(null)
  }

  if (charts.length === 0 && text === '')
    return (
      <PanelState title={t`脚本编辑器`}>
        <p>{t`写一段 Pine 脚本，检查没问题后加到图上。先在工作区里开一张图。`}</p>
      </PanelState>
    )

  return (
    <div className="kc-editor">
      <div className="kc-editor-bar" role="toolbar" aria-label={t`脚本编辑器`}>
        {charts.length > 1 && (
          <Select
            label={t`加到哪张图`}
            value={chart?.id ?? null}
            options={charts.map((widget) => [widget.id, widget.title ?? widget.symbol ?? widget.id] as const)}
            onValue={setPicked}
          />
        )}
        <Button
          variant="primary"
          size="sm"
          disabled={blocked || !chart}
          onClick={() => (onChart ? update(onChart.id) : add())}
        >
          {onChart ? t`更新图上的` : t`加到图上`}
        </Button>
        {onChart && <Button size="sm" disabled={blocked} onClick={add}>{t`另加一份`}</Button>}
        <Button size="sm" disabled={text === ''} onClick={() => void goToDefinition()}>
          {t`跳转到定义`}
        </Button>
        <Button size="sm" disabled={text === ''} onClick={() => void startRename()}>
          {t`重命名…`}
        </Button>
        {ok && (
          <span className="kc-editor-declared">
            {ok.declaration.title} · {ok.declaration.kind}
          </span>
        )}
      </div>
      {renaming && (
        <form
          className="kc-editor-rename"
          onSubmit={(event) => {
            event.preventDefault()
            void confirmRename()
          }}
        >
          <label>
            {t`把 ${renaming.name} 改名为`}
            <TextInput
              size="sm"
              value={renaming.value}
              autoFocus
              onChange={(event) => setRenaming({ ...renaming, value: event.target.value })}
            />
          </label>
          <Button size="sm" variant="primary" type="submit">
            {t`改名`}
          </Button>
          <Button size="sm" type="button" onClick={() => setRenaming(null)}>
            {t`取消`}
          </Button>
        </form>
      )}
      {note && (
        <div className="kc-editor-note" role="status">
          {note}
        </div>
      )}
      <textarea
        ref={area}
        className={inputClass({ multiline: true, className: 'kc-editor-area' })}
        aria-label={t`Pine 脚本`}
        spellCheck={false}
        value={text}
        placeholder={t`//@version=6\nindicator("我的指标", overlay = true)\nplot(ta.sma(close, 20))`}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'F12') {
            event.preventDefault()
            void goToDefinition()
          } else if (event.key === 'F2') {
            event.preventDefault()
            void startRename()
          }
        }}
      />
      <div className="kc-editor-side">
        <section aria-label={t`诊断`}>
          <h3>{t`诊断`}</h3>
          {text.trim() === '' ? (
            <p className="kc-editor-muted">{t`还没有脚本`}</p>
          ) : fresh === null ? (
            <p className="kc-editor-muted">{t`检查中…`}</p>
          ) : fresh.error !== null ? (
            <p className="kc-editor-bad">{fresh.error}</p>
          ) : diagnostics.length === 0 ? (
            <p className="kc-editor-muted">{t`没有问题`}</p>
          ) : (
            <ul>
              {diagnostics.map((item, index) => {
                const [from, to] = diagnosticRange(text, item)
                const at = lineColumn(text, from)
                return (
                  <li key={index} className={item.severity === 'error' ? 'is-error' : 'is-warning'}>
                    <button type="button" onClick={() => select(from, to)}>
                      {t`第 ${at.line} 行：${item.message}`}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
        <section aria-label={t`参数`}>
          <h3>{t`参数`}</h3>
          {ok === null ? null : ok.inputs.length === 0 ? (
            <p className="kc-editor-muted">{t`脚本没有声明参数`}</p>
          ) : (
            <ul>
              {ok.inputs.map((input) => (
                <li key={input.id}>
                  {inputLabel(input)} <span className="kc-editor-muted">{String(input.default ?? '')}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}
