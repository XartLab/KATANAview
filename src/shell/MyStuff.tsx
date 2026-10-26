// SPDX-License-Identifier: AGPL-3.0-only
import { Tabs } from '@base-ui/react/tabs'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Check, Pencil, Play, Trash2, X } from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'
import { SCRIPT_REF } from '../analysis/script/definition'
import type { SavedScript } from '../analysis/script/library'
import { exportTemplate } from '../panels/kit/templates'
import type { ActionResult } from '../panels/kit/types'
import { specFor } from '../panels/registry'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { Led } from '../ui/Led'
import { TextInput } from '../ui/TextInput'
import type { ConsoleWorkspace } from '../workspace/model'
import type { ConsoleController } from '../workspace/store'
import { currentChartId, MY_STUFF_TABS, myStuffRows, type MyStuffRow, type MyStuffTab } from './my-stuff'

// 「我的」的正文（#724）：三个标签（脚本、图表模板、工作区），每个一张表。行操作：打开、改名、删除；删了给「已删除 · 撤销」。
// 只读写现有的存储，修改只经各自现有的唯一入口：
//   脚本 → controller.scriptLibraryAction（指标库「我的脚本」也走它）；加到图上 → panelAction 的 addLayer；
//   图表模板 → panelAction 的 template（模板簿只能经一张图改，跟图表顶栏「图表模板」同一条路），所以要有一张当前的图；
//   工作区 → 跟标签栏同一套（切换、改名、删除），撤销删除经 controller.restoreWorkspace 原样放回。
// 照 OpenMarket 指标库 My scripts 与工作区管理器（2026-10-23 读自 openmarket.xyz/learn），不做发布、分享、导入。

type Removed = { name: string; undo: () => ActionResult }
type Note = { text: string; bad: boolean }

export function MyStuff({
  controller,
  workspaceId,
  initialTab = 'scripts',
  onLoad,
  onRemoveWorkspace,
}: {
  controller: ConsoleController
  workspaceId: string
  initialTab?: MyStuffTab
  /** 切到某个工作区（跟主菜单 › 工作区同一个）。 */
  onLoad: (id: string) => void
  /** 删掉某个工作区（跟标签栏的关闭同一个）：删成了回 true。 */
  onRemoveWorkspace: (id: string) => boolean
}) {
  const { t, i18n } = useLingui()
  const scripts = useSelector(controller.store, (state) => state.prefs.scripts)
  const chartTemplates = useSelector(controller.store, (state) => state.templates.chart)
  const workspaces = useSelector(controller.store, (state) => state.workspace.workspaces)
  const [tab, setTab] = useState<MyStuffTab>(initialTab)
  const [editing, setEditing] = useState<{ key: string; value: string } | null>(null)
  const [removed, setRemoved] = useState<Removed | null>(null)
  const [note, setNote] = useState<Note | null>(null)

  const chartId = currentChartId(workspaces.find((item) => item.id === workspaceId))
  const rows = myStuffRows(tab, { scripts, chartTemplates, workspaces, workspaceId })
  const noChart = t`当前工作区里没有图表，先开一张图`
  const blocked = tab === 'templates' && !chartId ? noChart : null

  const report = (result: ActionResult, done: string) => {
    setNote(result.ok ? { text: result.message ?? done, bad: false } : { text: result.message, bad: true })
    return result.ok
  }
  const onChart = (run: (id: string) => ActionResult, done: string) =>
    chartId ? report(run(chartId), done) : report({ ok: false, message: noChart }, '')

  const open = (row: MyStuffRow) => {
    setRemoved(null)
    if (tab === 'scripts') {
      const saved = scripts.find((item) => item.id === row.key)
      if (saved)
        onChart(
          (id) => controller.panelAction(id, { type: 'addLayer', ref: SCRIPT_REF, script: saved.script }),
          t`已把「${row.name}」加到图上`,
        )
    } else if (tab === 'templates')
      onChart(
        (id) => controller.panelAction(id, { type: 'template', op: 'load', name: row.key }),
        t`已把「${row.name}」套到图上`,
      )
    else onLoad(row.key)
  }

  const rename = (row: MyStuffRow, value: string) => {
    const name = value.trim()
    if (name === row.name) return setEditing(null)
    const done = t`已改名为「${name}」`
    const ok =
      tab === 'scripts'
        ? report(controller.scriptLibraryAction({ type: 'rename', id: row.key, name }), done)
        : tab === 'templates'
          ? onChart(
              (id) => controller.panelAction(id, { type: 'template', op: 'rename', name: row.key, newName: name }),
              done,
            )
          : report(
              controller.renameWorkspaceTab(row.key, name)
                ? { ok: true }
                : { ok: false, message: t`名字要是 1 到 64 个字` },
              done,
            )
    if (ok) setEditing(null)
  }

  const remove = (row: MyStuffRow) => {
    setEditing(null)
    const undone = t`已恢复「${row.name}」`
    let undo: (() => ActionResult) | null = null
    if (tab === 'scripts') {
      const index = scripts.findIndex((item) => item.id === row.key)
      const saved: SavedScript | undefined = scripts[index]
      if (saved && report(controller.scriptLibraryAction({ type: 'remove', id: saved.id }), ''))
        undo = () => controller.scriptLibraryAction({ type: 'restore', saved, index })
    } else if (tab === 'templates') {
      const json = chartTemplates ? exportTemplate(specFor('chart'), chartTemplates, row.key) : null
      const wasDefault = chartTemplates?.defaultName === row.key
      if (json && onChart((id) => controller.panelAction(id, { type: 'template', op: 'delete', name: row.key }), ''))
        undo = () => {
          if (!chartId) return { ok: false, message: noChart }
          const back = controller.panelAction(chartId, { type: 'template', op: 'import', json })
          if (back.ok && wasDefault) controller.panelAction(chartId, { type: 'template', op: 'default', name: row.key })
          return back
        }
    } else {
      const index = workspaces.findIndex((item) => item.id === row.key)
      const workspace: ConsoleWorkspace | undefined = workspaces[index]
      if (!workspace) return
      if (workspaces.length === 1) return setNote({ text: t`至少要留一个工作区`, bad: true })
      if (!onRemoveWorkspace(workspace.id))
        return setNote({ text: t`没删：这个工作区正在另一个窗口里打开，先在那个窗口里关掉它`, bad: true })
      undo = () =>
        controller.restoreWorkspace(workspace, index)
          ? { ok: true }
          : { ok: false, message: t`放不回去：工作区满了，或已经有同一个` }
    }
    if (!undo) return
    const restore = undo
    setNote(null)
    setRemoved({
      name: row.name,
      undo: () => {
        const result = restore()
        if (result.ok) setRemoved(null)
        report(result, undone)
        return result
      },
    })
  }

  const onEditKey = (row: MyStuffRow) => (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation()
    if (event.key === 'Enter' && editing) rename(row, editing.value)
    if (event.key === 'Escape') {
      event.preventDefault()
      setEditing(null)
    }
  }

  const label = (row: MyStuffRow) => (typeof row.type === 'string' ? row.type : i18n._(row.type))
  const sourceName = (row: MyStuffRow) => (row.source === 'agent' ? 'Agent' : row.source === 'me' ? t`我` : '—')

  return (
    <div className="kc-mine">
      <Tabs.Root
        className="kc-mine-root"
        value={tab}
        onValueChange={(next) => {
          setTab(next as MyStuffTab)
          setEditing(null)
          setNote(null)
        }}
      >
        <Tabs.List className="kc-mine-tabs" aria-label={t`我的东西`}>
          {MY_STUFF_TABS.map(([id, name]) => (
            <Tabs.Tab key={id} value={id} className="kc-mine-tab">
              {i18n._(name)}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        {MY_STUFF_TABS.map(([id, name]) => (
          <Tabs.Panel key={id} value={id} className="kc-mine-panel">
            {id === tab && (
              <div className="kc-mine-table" role="table" aria-label={i18n._(name)}>
                <div className="kc-mine-row is-head" role="row">
                  <span role="columnheader">{t`名字`}</span>
                  <span role="columnheader">{t`类型`}</span>
                  <span role="columnheader">{t`来源`}</span>
                  <span role="columnheader">{t`改动时间`}</span>
                  <span role="columnheader">
                    <span className="kc-visually-hidden">{t`操作`}</span>
                  </span>
                </div>
                {rows.length === 0 && (
                  <p className="kc-mine-empty">
                    {tab === 'scripts'
                      ? t`还没有存过指标脚本。在 Agent 对话的脚本卡上点「存为我的脚本」。`
                      : tab === 'templates'
                        ? t`还没有图表模板。在图表顶栏「图表模板」里点「另存为新模板」。`
                        : t`没有工作区。`}
                  </p>
                )}
                {rows.map((row) => {
                  const renaming = editing?.key === row.key
                  return (
                    <div
                      key={row.key}
                      role="row"
                      className={`kc-mine-row${row.current ? ' is-current' : ''}`}
                      aria-label={row.name}
                    >
                      <span role="cell" className="kc-mine-name">
                        {renaming ? (
                          <TextInput
                            size="sm"
                            aria-label={t`新名字：${row.name}`}
                            value={editing.value}
                            maxLength={64}
                            autoFocus
                            onChange={(event) => setEditing({ key: row.key, value: event.target.value })}
                            onKeyDown={onEditKey(row)}
                          />
                        ) : (
                          <>
                            {row.current && <Led state="on" label={t`正在看`} />}
                            <b>{row.name}</b>
                          </>
                        )}
                      </span>
                      <span role="cell">{label(row)}</span>
                      <span role="cell" title={row.source ? undefined : t`存储里没记来源`}>
                        {sourceName(row)}
                      </span>
                      <span role="cell" title={row.changedAt ? undefined : t`存储里没记改动时间`}>
                        —
                      </span>
                      <span role="cell" className="kc-mine-actions">
                        {renaming ? (
                          <>
                            <IconButton label={t`保存名字`} onClick={() => rename(row, editing.value)}>
                              <Check />
                            </IconButton>
                            <IconButton label={t`取消改名`} onClick={() => setEditing(null)}>
                              <X />
                            </IconButton>
                          </>
                        ) : (
                          <>
                            <IconButton
                              label={t`打开：${row.name}`}
                              title={
                                blocked ??
                                (tab === 'scripts'
                                  ? t`加到当前的图上`
                                  : tab === 'templates'
                                    ? t`套到当前的图上`
                                    : t`切过去`)
                              }
                              disabled={blocked !== null || (tab === 'scripts' && !chartId) || row.current}
                              onClick={() => open(row)}
                            >
                              <Play />
                            </IconButton>
                            <IconButton
                              label={t`改名：${row.name}`}
                              disabled={blocked !== null}
                              onClick={() => setEditing({ key: row.key, value: row.name })}
                            >
                              <Pencil />
                            </IconButton>
                            <IconButton
                              label={t`删除：${row.name}`}
                              disabled={blocked !== null}
                              onClick={() => remove(row)}
                            >
                              <Trash2 />
                            </IconButton>
                          </>
                        )}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </Tabs.Panel>
        ))}
      </Tabs.Root>
      <div className="kc-mine-foot" role="status">
        {removed ? (
          <>
            <span>{t`已删除「${removed.name}」`}</span>
            <span aria-hidden="true">·</span>
            <Button size="sm" onClick={removed.undo}>
              {t`撤销`}
            </Button>
          </>
        ) : note ? (
          <span className={note.bad ? 'is-bad' : ''}>{note.text}</span>
        ) : (
          blocked && <span>{blocked}</span>
        )}
      </div>
    </div>
  )
}
