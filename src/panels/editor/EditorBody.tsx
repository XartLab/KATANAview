// SPDX-License-Identifier: AGPL-3.0-only
import type { PineProfile, PineResult } from '@katanaview/pine-wasm'
import type { EditorView } from '@codemirror/view'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  MenuItemLabel,
} from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Check, Copy, Download, Ellipsis, FolderOpen, Pencil, Save, Trash2, X } from 'lucide-react'
import { useImperativeHandle, useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react'
import { pineSymbol } from '../../analysis/pine/client'
import { profilePine } from '../../analysis/pine/study'
import { openSourceIds } from '../../connections/connect/connection'
import { sourceFor } from '../../connections/sources/sources'
import { MAX_SCRIPT_CHARS, parseScript } from '../../analysis/script/definition'
import { pineFile, searchSavedScripts, type SavedScript } from '../../analysis/script/library'
import { Button } from '../../ui/Button'
import { IconButton, iconButtonClass } from '../../ui/IconButton'
import { TextInput } from '../../ui/TextInput'
import { chartFrame } from '../kit/chart-interval'
import { usePanelHost } from '../kit/host'
import { ScriptImports, exportScript, scriptDescription, scriptKind, useFileActions } from '../kit/ScriptImports'
import { applyFile, checkPine, registerScriptDraft } from '../kit/run-script'
import type { PanelContext } from '../kit/types'
import { CodeEditor } from './CodeEditor'
import { diagnosticRange, lineColumn } from './editor-model'
import '../../styles/editor.css'

/** 性能分析取图上品种最近多少根（引擎的耗时是按这个根数量的，见 packages/pine-wasm/README.md）。 */
const PROFILE_BARS = 5000

function readDraft(key: string) {
  try {
    const draft = JSON.parse(localStorage.getItem(key) ?? sessionStorage.getItem(key) ?? 'null')
    if (
      typeof draft?.script === 'string' &&
      typeof draft.previous === 'string' &&
      draft.script.length <= MAX_SCRIPT_CHARS
    )
      return { script: String(draft.script), previous: String(draft.previous) }
  } catch {
    // 禁用会话存储时仍可编辑、保存到库和导出。
  }
  return null
}

export function EditorBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const files = useSelector(host.store, (s) => s.prefs.scripts)
  const [filesOpen, setFilesOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [note, setNote] = useState('')
  const [tabs, setTabs] = useState<string[]>([])
  const selected = files.find((f) => f.id === ctx.settings.file)
  const actions = useFileActions(setNote)
  const pending = useRef<(() => Promise<boolean>) | null>(null)
  const [recovered, setRecovered] = useState<SavedScript[]>([])
  const recover = useCallback((draft: SavedScript) => setRecovered((current) => [...current, draft]), [])
  const open = useCallback(
    async (id: string) => {
      if (pending.current && !(await pending.current())) return
      const result = ctx.dispatch({ type: 'set', key: 'file', value: id })
      if (result.ok) setFilesOpen(false)
      setNote(result.ok ? '' : result.message)
    },
    [ctx],
  )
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
  if (selected && !tabs.includes(selected.id)) setTabs([...tabs, selected.id])
  const groups = useMemo(() => {
    const result: { strategy: SavedScript[]; indicator: SavedScript[]; draft: SavedScript[] } = {
      strategy: [],
      indicator: [],
      draft: [],
    }
    for (const file of searchSavedScripts(files, query)) result[scriptKind(file)].push(file)
    return result
  }, [query, files])
  const opened = tabs.flatMap((id) => files.filter((f) => f.id === id))
  async function close(id: string) {
    if (pending.current && !(await pending.current())) return
    const next = opened.filter((file) => file.id !== id)
    setTabs(next.map((file) => file.id))
    if (selected?.id === id) await open(next.at(-1)?.id ?? '')
  }
  return (
    <div className="kc-editor">
      <div className="kc-editor-files">
        <IconButton
          className="kc-editor-files-toggle"
          label={t`我的脚本`}
          aria-expanded={filesOpen}
          onClick={() => setFilesOpen(!filesOpen)}
        >
          <FolderOpen />
        </IconButton>
        <ScriptImports open={open} onError={setNote} />
      </div>
      {note && <div role="alert">{note}</div>}
      {recovered.map((draft, i) => (
        <Button key={i} size="sm" onClick={() => exportScript(draft)}>
          {t`未保存`} · {draft.name} · {t`导出`}
        </Button>
      ))}
      {actions.deleted && (
        <div role="status">
          {t`已删除 ${actions.deleted.saved.name}`}{' '}
          <Button
            size="sm"
            onClick={async () => {
              if (await actions.undo()) await open(actions.deleted!.saved.id)
            }}
          >{t`撤销`}</Button>
        </div>
      )}
      <div className="kc-editor-main" data-files-open={filesOpen}>
        <aside aria-label={t`我的脚本`}>
          <TextInput
            size="sm"
            aria-label={t`搜索脚本`}
            placeholder={t`搜索脚本`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {(['strategy', 'indicator', 'draft'] as const).map(
            (kind) =>
              groups[kind].length > 0 && (
                <section key={kind}>
                  <h3>{kind === 'strategy' ? t`策略` : kind === 'indicator' ? t`指标` : t`草稿`}</h3>
                  {groups[kind].map((f) => (
                    <button key={f.id} type="button" aria-pressed={f === selected} onClick={() => open(f.id)}>
                      {f.name}
                    </button>
                  ))}
                </section>
              ),
          )}
          {query && !Object.values(groups).some((group) => group.length) && <p>{t`没有匹配的脚本`}</p>}
        </aside>
        <div className="kc-editor-work">
          <div className="kc-editor-tabs">
            {opened.map((f) => (
              <div key={f.id}>
                <button type="button" aria-pressed={selected === f} onClick={() => open(f.id)}>
                  {f.name}
                </button>
                <IconButton label={t`关闭：${f.name}`} onClick={() => close(f.id)}>
                  <X />
                </IconButton>
              </div>
            ))}
          </div>
          {selected ? (
            <Document
              key={selected.id}
              ctx={ctx}
              file={selected}
              pending={pending}
              recover={recover}
              remove={async () => {
                if (await actions.remove(selected)) await close(selected.id)
              }}
              copy={async (file) => {
                const id = await actions.copy(file)
                if (id) await open(id)
              }}
            />
          ) : (
            <p>{t`新建或选择脚本`}</p>
          )}
        </div>
      </div>
    </div>
  )
}

function Document({
  ctx,
  file,
  remove,
  pending,
  recover,
  copy,
}: {
  ctx: PanelContext
  file: SavedScript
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
  const connections = useSelector(host.store, (s) => openSourceIds(s.prefs.connections))
  const view = useRef<EditorView | null>(null)
  const connect = useCallback((editor: EditorView | null) => {
    view.current = editor
  }, [])
  const draftKey = `katana.draft.${ctx.instance.id}.${file.id}`
  const [draft] = useState(() => readDraft(draftKey))
  const [text, setText] = useState(draft?.script ?? file.script)
  const [note, setNote] = useState('')
  const [renaming, setRenaming] = useState<{ name: string; symbol?: number } | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [check, setCheck] = useState<{ source: string; result: PineResult } | null>(null)
  const [profile, setProfile] = useState<{ source: string; data: PineProfile } | null>(null)
  const [profiling, setProfiling] = useState(false)
  const saved = useRef(draft?.previous ?? file.script)
  const latest = useRef(text)
  const keepDraft = useCallback(() => {
    try {
      if (saved.current === latest.current) localStorage.removeItem(draftKey)
      else localStorage.setItem(draftKey, JSON.stringify({ previous: saved.current, script: latest.current }))
      sessionStorage.removeItem(draftKey)
    } catch {
      setNote(t`保存失败，请检查浏览器存储空间`)
    }
  }, [draftKey, t])
  useEffect(() => registerScriptDraft(file.id, () => latest.current), [file.id])
  useEffect(() => {
    if (file.script === saved.current || latest.current !== saved.current || !view.current) return
    saved.current = file.script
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
      while (saved.current !== latest.current) {
        const script = latest.current
        const result = await host.scriptLibraryAction({
          type: 'edit',
          id: target.current,
          previous: saved.current,
          script,
        })
        if (!result.ok) {
          setNote(result.message)
          return false
        }
        target.current = result.id ?? target.current
        saved.current = script
        keepDraft()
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
  }, [host, file.id, keepDraft])
  useImperativeHandle(pending, () => save, [save])
  const initial = useRef(file)
  useEffect(() => {
    const flush = async () => {
      if (!(await save()) && latest.current !== saved.current) recover({ ...initial.current, script: latest.current })
    }
    window.addEventListener('pagehide', keepDraft)
    return () => {
      window.removeEventListener('pagehide', keepDraft)
      void flush()
    }
  }, [save, recover, keepDraft])
  useEffect(() => {
    if (text === saved.current) return
    // OpenMarket 编辑器的停笔保存间隔（#940）。
    const timer = setTimeout(save, 1200)
    return () => clearTimeout(timer)
  }, [save, text])
  useEffect(() => {
    if (!file.language) return
    let live = true
    const timer = setTimeout(
      () =>
        void checkPine(text).then((result) => {
          if (live) setCheck({ source: text, result })
        }),
      400,
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [file.language, text])
  const fresh = check?.source === text ? check.result : null
  const problems = useMemo(() => {
    const diagnostics = fresh?.ok ? fresh.warnings : fresh?.diagnostics
    return (diagnostics ?? []).map((d) => {
      const [from, to] = diagnosticRange(text, d)
      return {
        from,
        to,
        message: d.message,
        severity: d.severity === 'error' ? ('error' as const) : ('warning' as const),
      }
    })
  }, [fresh, text])
  const error = file.language
    ? fresh && !fresh.ok
      ? fresh.error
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
  async function symbol(rename: boolean) {
    const offset = view.current?.state.selection.main.from
    if (offset === undefined || !file.language) return
    const outcome = await pineSymbol({ source: text, offset })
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
      const result = await pineSymbol({ source: text, offset: renaming.symbol, newName: renaming.name })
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
  async function analyze() {
    if (!chart?.symbol) return setNote(t`没有联动的图表`)
    const interval = chartFrame(chart.config.settings)
    if (!interval) return setNote(t`性能分析只支持时间周期的图`)
    const source = sourceFor(chart.symbol, connections, chart.id)
    if (!source) return setNote(t`图表的数据源没有连接`)
    setProfiling(true)
    setNote('')
    try {
      const signal = new AbortController().signal
      const bars = await source.feed().getBars({ symbol: chart.symbol, interval, limit: PROFILE_BARS, signal })
      if (bars.length === 0) return setNote(t`没有取到 K 线`)
      const outcome = await profilePine(text, chart.symbol, bars)
      if (latest.current !== text) return
      if (!outcome.ok) return setNote(outcome.error)
      setProfile({ source: text, data: outcome.profile })
    } catch (error) {
      setNote(t`性能分析失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setProfiling(false)
    }
  }
  const measured = profile?.source === text ? profile.data : null
  function selectLine(line: number) {
    const found = view.current?.state.doc.line(line)
    if (found) select(found.from, found.to)
  }
  async function run() {
    if (!(await save()) || latest.current !== text) return
    let name = file.name
    if (file.language) {
      const result = fresh ?? (await checkPine(text))
      if (!view.current || latest.current !== text) return
      setCheck({ source: text, result })
      if (!result.ok) {
        setNote(result.error ?? t`请先修正脚本`)
        return
      }
      name = result.declaration.title.trim() || file.name
    }
    if (!chart) return setNote(t`没有联动的图表`)
    const result = applyFile(host, ctx.workspaceId, chart.id, { ...current, name })
    setNote(result.message ?? '')
  }
  return (
    <>
      <div className="kc-editor-bar" role="toolbar" aria-label={t`脚本编辑器`}>
        <Button size="sm" variant="primary" onClick={() => void run()}>
          {t({ message: '运行', context: 'run script' })}
        </Button>
        {file.language && (
          <Button size="sm" disabled={profiling} onClick={() => void analyze()}>
            {profiling ? t`分析中…` : t`性能分析`}
          </Button>
        )}
        <IconButton
          label={t`立即保存`}
          onClick={async () => {
            if (await save()) setNote(t`已保存`)
          }}
        >
          <Save />
        </IconButton>
        <IconButton label={t`改名`} onClick={() => setRenaming({ name: file.name })}>
          <Pencil />
        </IconButton>
        <IconButton
          label={t`复制`}
          onClick={async () => {
            if (await save()) copy(current)
          }}
        >
          <Copy />
        </IconButton>
        <IconButton label={t`导出`} onClick={() => exportScript(current)}>
          <Download />
        </IconButton>
        <IconButton label={t`删除`} onClick={() => setConfirm(true)}>
          <Trash2 />
        </IconButton>
        {file.language && (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger className={iconButtonClass()} aria-label={t`更多`} title={t`更多`}>
              <Ellipsis />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              onCloseAutoFocus={(event) => {
                if (view.current?.hasFocus || renaming) event.preventDefault()
              }}
            >
              <DropdownMenuItem onSelect={() => void symbol(false)}>
                <MenuItemLabel>{t`跳转到定义`}</MenuItemLabel>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void symbol(true)}>
                <MenuItemLabel>{t`重命名…`}</MenuItemLabel>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {confirm && (
        <div>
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
          className="kc-editor-rename"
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
      <CodeEditor
        connect={connect}
        value={text}
        label={file.language ? t`Pine 脚本` : t`脚本`}
        problems={problems}
        onChange={(value) => {
          latest.current = value
          setText(value)
          setNote('')
          keepDraft()
        }}
        onRun={() => void run()}
        onSave={save}
        onSymbol={(v) => void symbol(v)}
        onLimit={() => setNote(t`脚本超过 ${MAX_SCRIPT_CHARS} 字，请缩短后再保存`)}
      />
      <div className="kc-editor-status">
        {scriptDescription(current)} · {text !== file.script ? t`未保存` : t`已保存`}
      </div>
      <div className="kc-editor-side" role="status">
        {!chart && <span>{t`没有联动的图表`}</span>}
        {note && note !== error && <div>{note}</div>}
        {error && <div className="kc-editor-bad">{error}</div>}
        {file.language && !fresh && <span>{t`检查中…`}</span>}
        {measured && (
          <section aria-label={t`性能分析结果`}>
            <div>{t`${measured.bars} 根 K 线，默认参数，总耗时 ${measured.total_ms.toFixed(1)} 毫秒`}</div>
            {[...measured.lines]
              .sort((a, b) => b.share - a.share)
              .map((row) => (
                <button key={row.line} type="button" onClick={() => selectLine(row.line)}>
                  {t`第 ${row.line} 行 · ${(row.share * 100).toFixed(1)}% · ${row.executions} 次`}
                  <code> {text.split('\n')[row.line - 1]?.trim()}</code>
                </button>
              ))}
          </section>
        )}
        {problems.map((item, i) => (
          <button
            key={i}
            type="button"
            className={item.severity === 'error' ? 'kc-editor-bad' : ''}
            onClick={() => select(item.from, item.to)}
          >{t`第 ${lineColumn(text, item.from).line} 行：${item.message}`}</button>
        ))}
        {fresh?.ok &&
          fresh.inputs.map((input) => (
            <span key={input.id}>
              {input.title ?? input.id} · {String(input.default ?? '—')}{' '}
            </span>
          ))}
      </div>
    </>
  )
}
