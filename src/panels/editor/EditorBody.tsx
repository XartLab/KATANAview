// SPDX-License-Identifier: AGPL-3.0-only
import type { PineResult } from '@katanaview/pine-wasm'
import type { EditorView } from '@codemirror/view'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { toggleComment } from '@codemirror/commands'
import { foldAll, unfoldAll } from '@codemirror/language'
import { gotoLine, openSearchPanel } from '@codemirror/search'
import { Check, Ellipsis, Save, X } from 'lucide-react'
import {
  useImperativeHandle,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useLayoutEffect,
  type ComponentProps,
} from 'react'
import { pineSymbol } from '../../analysis/pine/client'
import { explainPineDiagnostic, formatPineDiagnostic, localizePineError } from '../../analysis/pine/diagnostics'
import { keepVersion, type VersionReason } from '../../analysis/script/history'
import { parseScript } from '../../analysis/script/definition'
import { pineFile, scriptFingerprint, type SavedScript } from '../../analysis/script/library'
import { uiNow } from '../../time/ui-clock'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import { usePineMarket } from '../kit/use-pine-market'
import { money, signed } from '../kit/number-text'
import { useStrategyRuns } from '../kit/order/strategy-runs'
import { clearTradeFocus, useTradeFocus } from '../kit/order/trade-focus'
import { exportScript, importFiles, scriptDescription, useFileActions, useScriptDrop } from '../kit/ScriptImports'
import { applyFile, checkPine, registerScriptDraft, scriptLayer } from '../kit/run-script'
import type { PanelContext } from '../kit/types'
import { aiBrief, withoutFence } from './ai-brief'
import { CodeEditor } from './CodeEditor'
import { EditorCommands, type EditorCommand } from './EditorCommands'
import { ConsoleList } from './ConsoleList'
import { changeEditorView, rememberScript, useEditorView } from './editor-view'
import { HistoryPane } from './HistoryPane'
import { afterClose, openTabs } from './open-tabs'
import { LogList } from './LogList'
import { OpenTabs } from './OpenTabs'
import { tryVersion } from './try-version'
import { useConsole } from './use-console'
import { decodeDraft, diagnosticRange, encodeDraft, lineColumn, runtimeErrorProblem } from './editor-model'
import { nameFix } from './pine-assist'
import { usePineInsights } from './pine-insights'
import { ScriptPicker } from './ScriptPicker'
import { RowButton } from './RowButton'
import { findTradeOrigin } from './trade-origin'
import { TradeOriginBar } from './TradeOriginBar'
import '../../styles/contour-ground.css'
import '../../styles/editor.css'

const draftDirty = (value: string, saved: string | null, savedHash: string) =>
  saved !== null ? value !== saved : scriptFingerprint(value) !== savedHash

/** 编辑器里的换行只有 \n；带 \r\n 的旧脚本先换成一样的，位置才对得上。 */
const asShown = (script: string) => script.replace(/\r\n?/g, '\n')

function readDraft(key: string) {
  try {
    return decodeDraft(localStorage.getItem(key) ?? sessionStorage.getItem(key))
  } catch {
    // 禁用会话存储时仍可编辑、保存到库和导出。
  }
  return null
}

export function EditorBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const files = useSelector(host.store, (s) => s.prefs.scripts)
  const [note, setNote] = useState('')
  const selected = files.find((f) => f.id === ctx.settings.file)
  const actions = useFileActions(setNote)
  const pending = useRef<(() => Promise<boolean>) | null>(null)
  const [recovered, setRecovered] = useState<SavedScript[]>([])
  const recover = useCallback((draft: SavedScript) => setRecovered((current) => [...current, draft]), [])
  const open = useCallback(
    async (id: string) => {
      if (pending.current && !(await pending.current())) return
      const result = ctx.dispatch({ type: 'set', key: 'file', value: id })
      setNote(result.ok ? '' : result.message)
    },
    [ctx],
  )
  const ids = useMemo(() => files.map((f) => f.id), [files])
  const tabs = openTabs(ctx.settings.open, ids, selected?.id)
  const stored = tabs.join(',')
  const keepTabs = useRef(ctx.dispatch)
  useLayoutEffect(() => {
    keepTabs.current = ctx.dispatch
  })
  useEffect(() => {
    if (selected?.id) rememberScript(selected.id)
  }, [selected?.id])
  useEffect(() => {
    if (stored !== (ctx.settings.open ?? '')) keepTabs.current({ type: 'set', key: 'open', value: stored })
  }, [stored, ctx.settings.open])
  const close = async (id: string) => {
    const next = afterClose(tabs, id, selected?.id)
    if (next.selected && next.selected !== selected?.id) await open(next.selected)
    ctx.dispatch({ type: 'set', key: 'open', value: next.tabs.join(',') })
  }
  const migrated = useRef(false)
  useEffect(() => {
    if (migrated.current || selected) return
    migrated.current = true
    queueMicrotask(async () => {
      const legacy = ctx.settings.source
      if (typeof legacy === 'string' && legacy) {
        const result = await host.scriptLibraryAction(pineFile(legacy, t`未命名`))
        if (!result.ok) return setNote(result.message)
        if (result.id) {
          await open(result.id)
          ctx.dispatch({ type: 'set', key: 'source', value: '' })
        }
      } else if (files.length) await open(files[0].id)
      else {
        const created = await host.scriptLibraryAction(pineFile('', t`未命名`))
        if (created.ok && created.id) await open(created.id)
        else if (!created.ok) setNote(created.message)
      }
    })
  }, [ctx, files, host, open, selected, t])
  useScriptDrop(async (dropped) => {
    const { first, errors } = await importFiles(host, dropped)
    if (errors.length) setNote(errors.join(' · '))
    else if (first) await open(first)
  })
  const picker: Picker = { files, selected, open: (id) => void open(id), onError: setNote }
  return (
    <div className="kc-editor">
      {note && <div role="alert">{note}</div>}
      {recovered.map((draft, i) => (
        <Button key={i} size="sm" onClick={() => exportScript(draft)}>
          {t`未保存`} · {draft.name} · {t`导出`}
        </Button>
      ))}
      {actions.deleted && (
        <div className="kc-editor-row" role="status">
          {t`已删除 ${actions.deleted.saved.name}`}
          <Button
            size="sm"
            onClick={async () => {
              if (await actions.undo()) await open(actions.deleted!.saved.id)
            }}
          >{t`撤销`}</Button>
        </div>
      )}
      <OpenTabs
        files={tabs.flatMap((id) => files.find((f) => f.id === id) ?? [])}
        selected={selected?.id}
        open={(id) => void open(id)}
        close={(id) => void close(id)}
      />
      {selected ? (
        <Document
          key={selected.id}
          ctx={ctx}
          file={selected}
          picker={picker}
          pending={pending}
          recover={recover}
          remove={async () => {
            if (await actions.remove(selected)) await open(files.find((f) => f.id !== selected.id)?.id ?? '')
          }}
          copy={async (file) => {
            const id = await actions.copy(file)
            if (id) await open(id)
          }}
        />
      ) : (
        <>
          <div className="kc-editor-bar">
            <ScriptPicker {...picker} commands={[]} />
          </div>
          <p>{t`新建或选择脚本`}</p>
        </>
      )}
    </div>
  )
}

type Picker = Omit<ComponentProps<typeof ScriptPicker>, 'commands'>

function Document({
  ctx,
  file,
  picker,
  remove,
  pending,
  recover,
  copy,
}: {
  ctx: PanelContext
  file: SavedScript
  picker: Picker
  pending: React.RefObject<(() => Promise<boolean>) | null>
  recover: (file: SavedScript) => void
  remove: () => void
  copy: (file: SavedScript) => void
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const panes = useSelector(
    host.store,
    (s) => s.workspace.workspaces.find((w) => w.id === ctx.workspaceId)?.layout.panes,
  )
  const charts = panes?.flatMap((p) => p.widgets.filter((w) => w.kind === 'chart')) ?? []
  const chart = ctx.settings.chart
    ? charts.find((c) => c.id === ctx.settings.chart)
    : (charts.find((c) => c.group !== null && c.group === ctx.instance.group) ??
      (charts.length === 1 ? charts[0] : null))
  const view = useRef<EditorView | null>(null)
  const connect = useCallback((editor: EditorView | null) => {
    view.current = editor
  }, [])
  const draftKey = `katana.draft.${ctx.instance.id}.${file.id}`
  const [draft] = useState(() => readDraft(draftKey))
  const [text, setText] = useState(draft?.script ?? file.script)
  const { note, entries, say, setNote } = useConsole()
  const [drawer, setDrawer] = useState<'console' | 'logs' | null>(null)
  const [past, setPast] = useState(false)
  const look = useEditorView()
  const runs = useStrategyRuns()
  const { id: script } = file
  const keep = useCallback(
    (reason: VersionReason, code: string) => void keepVersion({ script, at: uiNow(), code, reason }),
    [script],
  )
  const [renaming, setRenaming] = useState<{ name: string; symbol?: number } | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [palette, setPalette] = useState(false)
  const [cursor, setCursor] = useState({ line: 1, column: 1 })
  const [check, setCheck] = useState<{ source: string; result: PineResult } | null>(null)
  const savedHash = useRef(draft?.previousHash ?? scriptFingerprint(file.script))
  const saved = useRef<string | null>(
    !draft
      ? file.script
      : (draft.previous ?? (scriptFingerprint(file.script) === draft.previousHash ? file.script : null)),
  )
  const latest = useRef(text)
  const keepDraft = useCallback(() => {
    try {
      if (!draftDirty(latest.current, saved.current, savedHash.current)) localStorage.removeItem(draftKey)
      else localStorage.setItem(draftKey, encodeDraft(latest.current, savedHash.current))
      sessionStorage.removeItem(draftKey)
    } catch {
      setNote(t`保存失败，请检查浏览器存储空间`)
    }
  }, [draftKey, setNote, t])
  useEffect(() => registerScriptDraft(file.id, () => latest.current), [file.id])
  useEffect(() => {
    if (saved.current === null || file.script === saved.current || latest.current !== saved.current || !view.current)
      return
    saved.current = file.script
    savedHash.current = scriptFingerprint(file.script)
    view.current.dispatch({ changes: { from: 0, to: view.current.state.doc.length, insert: file.script } })
  }, [file.script])
  const writing = useRef<Promise<boolean> | null>(null)
  const target = useRef(file.id)
  const dispatch = useRef(ctx.dispatch)
  useLayoutEffect(() => {
    dispatch.current = ctx.dispatch
  })
  const save = useCallback(() => {
    if (writing.current) return writing.current
    const write = async () => {
      while (draftDirty(latest.current, saved.current, savedHash.current)) {
        const script = latest.current
        const result = await host.scriptLibraryAction(
          saved.current !== null
            ? { type: 'edit', id: target.current, previous: saved.current, script }
            : { type: 'edit', id: target.current, previousHash: savedHash.current, script },
        )
        if (!result.ok) {
          setNote(result.message)
          return false
        }
        target.current = result.id ?? target.current
        // 头一回改：改之前的原文先留一版。
        if (saved.current) keep('auto', saved.current)
        saved.current = script
        savedHash.current = scriptFingerprint(script)
        keepDraft()
        keep('auto', script)
      }
      if (target.current !== file.id) {
        dispatch.current({ type: 'set', key: 'file', value: target.current })
        return false
      }
      return true
    }
    writing.current = write().finally(() => {
      writing.current = null
    })
    return writing.current
  }, [host, file.id, keepDraft, setNote, keep])
  useImperativeHandle(pending, () => save, [save])
  const initial = useRef(file)
  useEffect(() => {
    const flush = async () => {
      if (!(await save()) && draftDirty(latest.current, saved.current, savedHash.current))
        recover({ ...initial.current, script: latest.current })
    }
    window.addEventListener('pagehide', keepDraft)
    return () => {
      window.removeEventListener('pagehide', keepDraft)
      void flush()
    }
  }, [save, recover, keepDraft])
  useEffect(() => {
    if (!draftDirty(text, saved.current, savedHash.current)) return
    // OpenMarket 编辑器的停笔保存间隔（#940）。
    const timer = setTimeout(save, 1200)
    return () => clearTimeout(timer)
  }, [save, text])
  useEffect(() => {
    if (!file.language) return
    let live = true
    const timer = setTimeout(
      () =>
        void checkPine(asShown(text)).then((result) => {
          if (live) setCheck({ source: text, result })
        }),
      400,
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [file.language, text])
  const layer = chart && scriptLayer(chart, file)
  const report = runs.find((item) => item.chartId === chart?.id && item.layerId === layer?.id)
  const runtimeError =
    file.language &&
    report?.status.kind === 'error' &&
    layer?.script !== undefined &&
    asShown(text) === asShown(layer.script)
      ? report.status.message
      : null
  const fresh = check?.source === text ? check.result : null
  const problems = useMemo(() => {
    const shown = asShown(text)
    const diagnostics = fresh?.ok ? fresh.warnings : fresh?.diagnostics
    const list = (diagnostics ?? []).map((d) => {
      const [from, to] = diagnosticRange(shown, d)
      return {
        from,
        to,
        message: explainPineDiagnostic(d),
        severity: d.severity === 'error' ? ('error' as const) : ('warning' as const),
        fix: nameFix(d.code, shown, from, to),
      }
    })
    if (list.length > 0 || !runtimeError) return list
    const item = runtimeErrorProblem(shown, runtimeError)
    return item ? [item] : list
  }, [fresh, runtimeError, text])
  const marks = useMemo(
    () =>
      problems.map(({ fix, ...item }) =>
        fix
          ? {
              ...item,
              actions: [
                {
                  name: t`改成 ${fix}`,
                  apply: (editor: EditorView, from: number, to: number) =>
                    editor.dispatch({ changes: { from, to, insert: fix }, userEvent: 'input.fix' }),
                },
              ],
            }
          : item,
      ),
    [problems, t],
  )
  // 还没写就不报错，按「加到图表」时才说。
  const error = !text.trim()
    ? ''
    : file.language
      ? fresh && !fresh.ok
        ? localizePineError(fresh.error)
        : runtimeError
          ? localizePineError(runtimeError)
          : null
      : (() => {
          const parsed = parseScript(text)
          return parsed.ok ? null : parsed.problems[0]
        })()
  const current = { ...file, script: text }
  function select(from: number, to: number) {
    view.current?.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true })
    view.current?.focus()
  }
  function repair(item: { from: number; to: number; fix: string | null }) {
    if (!item.fix) return
    view.current?.dispatch({
      changes: { from: item.from, to: item.to, insert: item.fix },
      selection: { anchor: item.from + item.fix.length },
      userEvent: 'input.fix',
    })
    view.current?.focus()
  }
  const inEditor = (command: (editor: EditorView) => boolean) => () => {
    if (!view.current) return
    view.current.focus()
    command(view.current)
  }
  async function symbol(rename: boolean) {
    const offset = view.current?.state.selection.main.from
    if (offset === undefined || !file.language) return
    const outcome = await pineSymbol({ source: asShown(text), offset })
    if (latest.current !== text) return
    if (!outcome.ok || !outcome.symbol.found) return setNote(t`光标不在一个名字上`)
    const { name, definition } = outcome.symbol
    if (rename) setRenaming({ name, symbol: offset })
    else if (definition) select(definition[0], definition[1])
    else setNote(t`这就是 ${name} 的定义`)
  }
  async function rename() {
    if (!renaming) return
    if (renaming.symbol === undefined) {
      const result = await host.scriptLibraryAction({ type: 'rename', id: file.id, name: renaming.name })
      if (!result.ok) return setNote(result.message)
    } else {
      const result = await pineSymbol({ source: asShown(text), offset: renaming.symbol, newName: renaming.name })
      if (!result.ok || !result.symbol.found || !result.symbol.rename || text !== latest.current)
        return setNote(t`改不了名`)
      const change = result.symbol.rename
      if (!change.ok)
        return setNote(
          change.reason === 'conflict' ? t`这个名字会跟别的名字混，换一个` : t`不是合法的名字：${change.message}`,
        )
      view.current?.dispatch({ changes: change.edits.map(([from, to, insert]) => ({ from, to, insert })) })
    }
    setRenaming(null)
    setNote('')
    view.current?.focus()
  }
  const insights = usePineInsights({
    text,
    latest,
    chart,
    setNote,
    cursorLine: () => {
      const state = view.current?.state
      return state ? state.doc.lineAt(state.selection.main.head).number : 1
    },
    selectLine: (line) => {
      const found = view.current?.state.doc.line(line)
      if (found) select(found.from, found.to)
    },
  })
  async function run() {
    if (!(await save()) || latest.current !== text) return
    let name = file.name
    if (file.language) {
      const result = fresh ?? (await checkPine(asShown(text)))
      if (!view.current || latest.current !== text) return
      setCheck({ source: text, result })
      if (!result.ok) {
        const shown = asShown(text)
        const all = (result.diagnostics ?? []).filter((d) => d.severity === 'error')
        for (const d of all.slice().reverse())
          say(formatPineDiagnostic(d, shown), 'error', lineColumn(shown, diagnosticRange(shown, d)[0]).line)
        if (all.length === 0) say(localizePineError(result.error) ?? t`请先修正脚本`, 'error')
        return
      }
      name = result.declaration.title.trim() || file.name
    }
    if (!chart) return setNote(t`没有联动的图表`)
    const result = applyFile(host, ctx.workspaceId, chart.id, { ...current, name })
    say(result.message ?? '', result.ok ? 'state' : 'error')
    if (result.ok) keep('chart', text)
  }
  const hasSameProblem = problems.some(
    (item) => t`第 ${lineColumn(asShown(text), item.from).line} 行：${item.message}` === note,
  )
  const showNote = Boolean(note && note !== error && !hasSameProblem && !runtimeError)
  const copySelection = async (remove: boolean) => {
    const editor = view.current
    if (!editor) return
    const { from, to } = editor.state.selection.main
    try {
      await navigator.clipboard.writeText(editor.state.sliceDoc(from, to))
    } catch {
      return setNote(t`浏览器不让用剪贴板，请按 Ctrl+C`)
    }
    if (remove && latest.current === text) editor.dispatch({ changes: { from, to }, userEvent: 'delete.cut' })
  }
  const paste = async () => {
    try {
      const clip = withoutFence(await navigator.clipboard.readText())
      const editor = view.current
      if (editor) editor.dispatch({ ...editor.state.replaceSelection(clip), userEvent: 'input.paste' })
    } catch {
      setNote(t`浏览器不让用剪贴板，请按 Ctrl+V`)
    }
  }
  const onChart = Boolean(chart && scriptLayer(chart, file))
  const runLabel = onChart ? t`更新图表` : t`加到图表`
  const saveNow = async () => {
    if (!(await save())) return
    say(t`已保存`, 'state')
    keep('save', latest.current)
  }
  const market = usePineMarket(chart?.id ?? '', chart?.symbol ?? null)
  const tradeFocus = useTradeFocus(ctx.workspaceId, chart?.id ?? '')
  const activeFocus =
    tradeFocus && chart && layer && tradeFocus.runKey === `${chart.id}:${layer.id}` ? tradeFocus : null
  const tradeOrigin = useMemo(() => {
    if (!activeFocus || !file.language) return null
    return findTradeOrigin(asShown(text), activeFocus.trade, activeFocus.report.signals)
  }, [activeFocus, file.language, text])
  const tradeSourceChanged = Boolean(
    activeFocus && layer?.script !== undefined && asShown(text) !== asShown(layer.script),
  )
  const tradeDecoration = useMemo(() => {
    if (!activeFocus || !tradeOrigin) return null
    const id = activeFocus.trade.id + 1
    return {
      focusToken: activeFocus,
      entryLines: tradeOrigin.entryLines,
      exitLines: tradeOrigin.exitLines,
      entryTag: t`#${id} 进场`,
      exitTag: t`#${id} 出场`,
      scrollLine: tradeOrigin.entryLines[0] ?? tradeOrigin.exitLines[0] ?? null,
    }
  }, [activeFocus, tradeOrigin, t])
  const goto = (line: number) => {
    const doc = view.current?.state.doc
    if (doc && line <= doc.lines) select(doc.line(line).from, doc.line(line).to)
  }
  const askAi = async () => {
    const tried = report && (await tryVersion(text, report))
    const shown = asShown(text)
    try {
      await navigator.clipboard.writeText(
        aiBrief({
          code: shown,
          problems: problems.map((item) => ({ line: lineColumn(shown, item.from).line, message: item.message })),
          ...(report && tried
            ? {
                result: {
                  symbol: report.symbol,
                  net: signed(tried.cell.net),
                  trades: tried.cell.trades,
                  drawdown: money(tried.cell.drawdown),
                },
              }
            : {}),
        }),
      )
      say(t`已复制，贴给任何 AI 都能改`, 'state')
    } catch {
      setNote(t`浏览器不让用剪贴板`)
    }
  }
  const restore = (code: string) => {
    keep('restore', latest.current)
    view.current?.dispatch({
      changes: { from: 0, to: view.current.state.doc.length, insert: asShown(code) },
      userEvent: 'input.restore',
    })
    setPast(false)
    say(t`已恢复，Ctrl+Z 能退回`, 'state')
  }
  const commands: EditorCommand[] = [
    { id: 'run', label: runLabel, group: t`脚本`, run: () => void run(), keys: 'Ctrl+Enter', menu: 1 },
    { id: 'save', label: t`立即保存`, group: t`脚本`, run: () => void saveNow(), keys: 'Ctrl+S' },
    { id: 'history', label: t`历史版本`, group: t`脚本`, run: () => setPast(true) },
    { id: 'rename-file', label: t`脚本改名`, group: t`脚本`, run: () => setRenaming({ name: file.name }) },
    {
      id: 'copy',
      label: t`复制一份`,
      group: t`脚本`,
      run: async () => {
        if (await save()) copy(current)
      },
    },
    { id: 'export', label: t`导出`, group: t`脚本`, run: () => exportScript(current) },
    { id: 'remove', label: t`删除脚本`, group: t`脚本`, run: () => setConfirm(true) },
    { id: 'ask-ai', label: t`复制给 AI`, group: t`脚本`, run: () => void askAi(), menu: 4 },
    ...(file.language
      ? [
          {
            id: 'definition',
            label: t`跳转到定义`,
            group: t`代码`,
            run: () => void symbol(false),
            keys: 'F12',
            menu: 2,
          },
          {
            id: 'rename',
            label: t`重命名这个名字`,
            group: t`代码`,
            run: () => void symbol(true),
            keys: 'F2',
            menu: 2,
          },
        ]
      : []),
    { id: 'cut', label: t`剪切`, group: t`代码`, run: () => void copySelection(true), keys: 'Ctrl+X', menu: 0 },
    { id: 'copy-text', label: t`复制`, group: t`代码`, run: () => void copySelection(false), keys: 'Ctrl+C', menu: 0 },
    { id: 'paste', label: t`粘贴`, group: t`代码`, run: () => void paste(), keys: 'Ctrl+V', menu: 0 },
    { id: 'comment', label: t`注释或取消注释`, group: t`代码`, run: inEditor(toggleComment), keys: 'Ctrl+/', menu: 2 },
    { id: 'find', label: t`查找和替换`, group: t`代码`, run: inEditor(openSearchPanel), keys: 'Ctrl+F', menu: 2 },
    { id: 'line', label: t`跳到第几行`, group: t`代码`, run: inEditor(gotoLine), keys: 'Alt+G' },
    { id: 'fold', label: t`全部折起`, group: t`代码`, run: inEditor(foldAll), keys: 'Ctrl+Alt+[' },
    { id: 'unfold', label: t`全部展开`, group: t`代码`, run: inEditor(unfoldAll), keys: 'Ctrl+Alt+]' },
    {
      id: 'wrap',
      label: look.wrap ? t`关掉自动换行` : t`自动换行`,
      group: t`显示`,
      run: () => changeEditorView({ wrap: !look.wrap }),
      keys: 'Alt+Z',
    },
    { id: 'bigger', label: t`放大字号`, group: t`显示`, run: () => changeEditorView({ zoom: look.zoom + 1 }) },
    { id: 'smaller', label: t`缩小字号`, group: t`显示`, run: () => changeEditorView({ zoom: look.zoom - 1 }) },
    { id: 'zoom', label: t`恢复字号`, group: t`显示`, run: () => changeEditorView({ zoom: 0 }) },
    {
      id: 'ruler',
      label: look.ruler ? t`隐藏 80 列线` : t`显示 80 列线`,
      group: t`显示`,
      run: () => changeEditorView({ ruler: !look.ruler }),
    },
    {
      id: 'suggest',
      label: look.suggest ? t`打字时不弹补全` : t`打字时弹补全`,
      group: t`显示`,
      run: () => changeEditorView({ suggest: !look.suggest }),
    },
    { id: 'console', label: t`控制台`, group: t`调试`, run: () => setDrawer('console') },
    ...(file.language
      ? [
          { id: 'logs', label: t`脚本日志`, group: t`调试`, run: () => setDrawer('logs') },
          {
            id: 'inspect',
            label: t`看这一行的变量`,
            group: t`调试`,
            run: insights.inspect,
            menu: 3,
            disabled: insights.busy,
          },
          {
            id: 'analyze',
            label: t`性能分析`,
            group: t`调试`,
            run: insights.analyze,
            menu: 3,
            disabled: insights.busy,
          },
        ]
      : []),
  ]
  const dirty = text !== file.script
  const hasSide = showNote || error || problems.length > 0 || insights.shown
  return (
    <>
      <div className="kc-editor-bar" role="toolbar" aria-label={t`脚本编辑器`}>
        <ScriptPicker {...picker} commands={commands} />
        <IconButton label={t`立即保存`} data-dirty={dirty || undefined} onClick={() => void saveNow()}>
          <Save />
        </IconButton>
        <span className="kc-editor-gap" />
        <Button size="sm" variant="primary" onClick={() => void run()}>
          {runLabel}
        </Button>
        <IconButton label={t`全部命令`} title={t`全部命令 F1`} onClick={() => setPalette(true)}>
          <Ellipsis />
        </IconButton>
      </div>
      {confirm && (
        <div className="kc-editor-row" role="alert">
          {t`删除文件？图上已有的图层会保留。`}
          <Button
            size="sm"
            onClick={async () => {
              if (await save()) remove()
            }}
          >{t`确认删除`}</Button>
          <Button size="sm" onClick={() => setConfirm(false)}>{t`取消`}</Button>
        </div>
      )}
      {renaming && (
        <form
          className="kc-editor-row"
          onSubmit={(e) => {
            e.preventDefault()
            void rename()
          }}
        >
          <TextInput
            size="sm"
            aria-label={t`新名字`}
            value={renaming.name}
            autoFocus
            onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
          />
          <IconButton label={t`保存名字`} onClick={() => void rename()}>
            <Check />
          </IconButton>
          <IconButton label={t`取消改名`} onClick={() => setRenaming(null)}>
            <X />
          </IconButton>
        </form>
      )}
      {activeFocus && tradeOrigin && chart && !past && (
        <TradeOriginBar
          trade={activeFocus.trade}
          origin={tradeOrigin}
          sourceChanged={tradeSourceChanged}
          onJump={goto}
          onClose={() => clearTradeFocus(ctx.workspaceId, chart.id)}
        />
      )}
      {past && <HistoryPane script={file.id} text={text} run={report} restore={restore} close={() => setPast(false)} />}
      <EditorCommands
        commands={commands}
        open={palette}
        onOpenChange={setPalette}
        onMenuClose={() => view.current?.focus()}
      >
        <div className="kc-editor-code" hidden={past}>
          <CodeEditor
            connect={connect}
            value={text}
            memory={draftKey}
            label={file.language ? t`Pine 脚本` : t`脚本`}
            assist={Boolean(file.language)}
            problems={marks}
            tradeOrigin={tradeDecoration}
            onChange={(value) => {
              latest.current = value
              setText(value)
              setNote('')
              keepDraft()
            }}
            onRun={() => void run()}
            onSave={() => void saveNow()}
            onSymbol={(v) => void symbol(v)}
            onCommands={() => setPalette(true)}
            onCursor={(line, column) => setCursor({ line, column })}
          />
        </div>
      </EditorCommands>
      {drawer && !past && (
        <div className="kc-editor-side" data-drawer>
          <IconButton className="kc-editor-side-close" label={t`收起`} onClick={() => setDrawer(null)}>
            <X />
          </IconButton>
          {drawer === 'console' ? (
            <ConsoleList entries={entries} goto={goto} />
          ) : (
            <LogList
              source={asShown(text)}
              ready={Boolean(fresh?.ok)}
              params={layer?.params}
              market={report?.pineRun?.market ?? market}
              load={async () =>
                // 图上那份报告手里就有同一段行情；没放到图上才去取。
                report?.pineMarket ? { symbol: report.symbol, bars: report.pineMarket.bars } : insights.chartBars()
              }
              show={({ line, symbol, bars, bar }) => {
                if (line !== undefined) goto(line)
                const [from, to] = [bars[Math.max(0, bar - 60)], bars[Math.min(bars.length - 1, bar + 20)]]
                if (chart && from && to)
                  host.panelAction(chart.id, { type: 'showRange', symbol, from: from.time, to: to.time })
              }}
            />
          )}
        </div>
      )}
      {hasSide && !drawer && !past && (
        <div className="kc-editor-side" role="status">
          {insights.shown && (
            <IconButton className="kc-editor-side-close" label={t`收起结果`} onClick={insights.close}>
              <X />
            </IconButton>
          )}
          {showNote && <div>{note}</div>}
          {error && problems.length === 0 && <div className="kc-editor-bad">{error}</div>}
          {file.language && insights.results}
          {problems.map((item, i) => (
            <div key={i} className="kc-editor-problem" data-severity={item.severity}>
              <RowButton onClick={() => select(item.from, item.to)}>
                {t`第 ${lineColumn(asShown(text), item.from).line} 行：${item.message}`}
              </RowButton>
              {item.fix && <Button size="sm" onClick={() => repair(item)}>{t`改成 ${item.fix}`}</Button>}
            </div>
          ))}
        </div>
      )}
      <div className="kc-editor-status">
        <span>
          {scriptDescription(current)} · {dirty ? t`未保存` : t`已保存`}
          {!chart && ` · ${t`没有联动的图表`}`}
          {file.language && !fresh && ` · ${t`检查中…`}`}
          {insights.busy && ` · ${t`正在跑脚本…`}`}
        </span>
        <span>
          {(['console', 'logs'] as const).map(
            (name) =>
              (name === 'console' || file.language) && (
                <RowButton
                  key={name}
                  aria-pressed={drawer === name}
                  onClick={() => setDrawer(drawer === name ? null : name)}
                >
                  {name === 'console' ? t`控制台` : t`日志`}
                </RowButton>
              ),
          )}
          {t`第 ${cursor.line} 行，第 ${cursor.column} 列`}
        </span>
      </div>
    </>
  )
}
