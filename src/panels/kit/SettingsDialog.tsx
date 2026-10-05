import { Dialog } from '@base-ui/react/dialog'
import { Switch } from '@base-ui/react/switch'
import { Tabs } from '@base-ui/react/tabs'
import { useState, type ChangeEvent } from 'react'
import { orderedTools, resolveColumns } from './config'
import { exportTemplate, templateDirty, type TemplateBook } from './templates'
import type { ActionResult, FieldSpec, PanelContext, PanelAction } from './types'

// 唯一的面板设置对话框：spec.fields 按 tab 渲染，外加 kit 统一提供的「列」「工具条」「模板」三页。
// 所有修改都走 ctx.dispatch，和 Agent 走的是同一条通道。

export function SettingsDialog({ ctx, book, open, tab, onTab, onOpenChange, title }: {
  ctx: PanelContext
  book: TemplateBook
  open: boolean
  tab: string
  onTab: (tab: string) => void
  onOpenChange: (open: boolean) => void
  title: string
}) {
  const tabs: (readonly [string, string])[] = [...ctx.spec.tabs]
  if (ctx.spec.columns?.length) tabs.push(['columns', '列'])
  if (ctx.spec.tools?.length) tabs.push(['toolbar', '工具条'])
  tabs.push(['templates', '模板'])
  const current = tabs.some(([id]) => id === tab) ? tab : tabs[0][0]
  const templateLabel = ctx.instance.config.template ? `${ctx.instance.config.template}${templateDirty(ctx.spec, book, ctx.instance.config) ? ' ●' : ''}` : '未命名'

  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Backdrop className="console-mode kc-dialog-backdrop" />
      <Dialog.Popup className="console-mode kc-dialog kc-settings">
        <header className="kc-dialog-head">
          <Dialog.Title>{title} · 设置</Dialog.Title>
          <span className="kc-settings-template" title="当前模板">模板：{templateLabel}</span>
          <Dialog.Close className="kc-icon-button" aria-label="关闭设置">×</Dialog.Close>
        </header>
        <Dialog.Description className="kc-visually-hidden">修改此面板的设置、列、工具条与模板。</Dialog.Description>
        <Tabs.Root className="kc-settings-body" value={current} onValueChange={(value) => onTab(String(value))} orientation="vertical">
          <Tabs.List className="kc-settings-tabs">
            {tabs.map(([id, label]) => <Tabs.Tab key={id} value={id} className="kc-settings-tab">{label}</Tabs.Tab>)}
          </Tabs.List>
          {ctx.spec.tabs.map(([id]) => <Tabs.Panel key={id} value={id} className="kc-settings-panel">
            {ctx.spec.fields.filter((field) => field.tab === id).map((field) => <FieldRow key={field.key} ctx={ctx} field={field} />)}
          </Tabs.Panel>)}
          {ctx.spec.columns?.length ? <Tabs.Panel value="columns" className="kc-settings-panel"><ColumnsTab ctx={ctx} /></Tabs.Panel> : null}
          {ctx.spec.tools?.length ? <Tabs.Panel value="toolbar" className="kc-settings-panel"><ToolbarTab ctx={ctx} /></Tabs.Panel> : null}
          <Tabs.Panel value="templates" className="kc-settings-panel"><TemplatesTab ctx={ctx} book={book} /></Tabs.Panel>
        </Tabs.Root>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
}

function FieldRow({ ctx, field }: { ctx: PanelContext; field: FieldSpec }) {
  const value = ctx.settings[field.key]
  const overridden = field.key in ctx.instance.config.settings
  const set = (next: unknown) => ctx.dispatch({ type: 'set', key: field.key, value: next as never })
  const id = `${ctx.instance.id}-${field.key}`
  let control
  switch (field.type) {
    case 'bool':
      control = <Switch.Root id={id} className="kc-switch" checked={value === true} onCheckedChange={(checked) => set(checked)}><Switch.Thumb className="kc-switch-thumb" /></Switch.Root>
      break
    case 'number':
      control = <span className="kc-number-input"><input id={id} type="number" value={String(value)} min={field.min} max={field.max} step={field.step ?? 1}
        onChange={(event) => { if (event.target.value !== '') set(event.target.value) }} />{field.unit && <span>{field.unit}</span>}</span>
      break
    case 'enum':
      control = <select id={id} value={String(value)} onChange={(event) => set(event.target.value)}>
        {field.options.map(([option, label]) => <option key={option} value={option}>{label}</option>)}
      </select>
      break
    case 'multi': {
      const list = Array.isArray(value) ? value : []
      control = <span className="kc-multi" id={id} role="group" aria-label={field.label}>{field.options.map(([option, label]) => <label key={option} className={list.includes(option) ? 'is-on' : ''}>
        <input type="checkbox" checked={list.includes(option)} onChange={() => set(list.includes(option) ? list.filter((item) => item !== option) : [...list, option])} />{label}
      </label>)}</span>
      break
    }
    case 'text':
      control = <input id={id} type="text" value={String(value)} maxLength={field.maxLength ?? 200} onChange={(event) => set(event.target.value)} />
      break
    case 'color':
      control = <span className="kc-color-input"><input id={id} type="color" value={value ? String(value) : '#808080'} onChange={(event) => set(event.target.value)} />
        <span>{value ? String(value) : '主题色'}</span></span>
      break
  }
  return <div className="kc-field" title={field.tip}>
    <label htmlFor={id}>{field.label}</label>
    <div className="kc-field-control">{control}</div>
    <button type="button" className="kc-field-reset" disabled={!overridden} onClick={() => ctx.dispatch({ type: 'set', key: field.key, value: field.default })} title="恢复默认">↺</button>
  </div>
}

function ColumnsTab({ ctx }: { ctx: PanelContext }) {
  const specs = ctx.spec.columns ?? []
  const columns = resolveColumns(specs, ctx.instance.config.columns)
  return <div className="kc-list-editor">
    <div className="kc-list-head"><span>显示</span><span>列</span><span>宽</span><span>顺序</span></div>
    {columns.map((column, index) => {
      const spec = specs.find((item) => item.id === column.id)!
      return <div className="kc-list-row" key={column.id}>
        <input type="checkbox" aria-label={`显示${spec.label}`} checked={column.visible} disabled={spec.fixed} onChange={(event) => ctx.dispatch({ type: 'column', id: column.id, visible: event.target.checked })} />
        <span>{spec.label}{spec.fixed && <small>固定</small>}</span>
        <input type="number" aria-label={`${spec.label}宽度`} min={24} max={480} value={column.width} onChange={(event) => ctx.dispatch({ type: 'column', id: column.id, width: Number(event.target.value) })} />
        <MoveButtons index={index} count={columns.length} onMove={(to) => ctx.dispatch({ type: 'moveColumn', id: column.id, to })} label={spec.label} />
      </div>
    })}
  </div>
}

function ToolbarTab({ ctx }: { ctx: PanelContext }) {
  const entries = orderedTools(ctx.spec.tools ?? [], ctx.instance.config.toolbar)
  return <div className="kc-list-editor">
    <div className="kc-list-head"><span>显示</span><span>工具</span><span>位置</span><span>顺序</span></div>
    {entries.map(({ tool, hidden }, index) => <div className="kc-list-row" key={tool.id}>
      <input type="checkbox" aria-label={`显示${tool.label}`} checked={!hidden} disabled={tool.keep} onChange={(event) => ctx.dispatch({ type: 'tool', id: tool.id, hidden: !event.target.checked })} />
      <span>{tool.label}{tool.keep && <small>常驻</small>}</span>
      <span className="kc-muted">{tool.side === 'left' ? '左组' : '右组'}</span>
      <MoveButtons index={index} count={entries.length} onMove={(to) => ctx.dispatch({ type: 'moveTool', id: tool.id, to })} label={tool.label} />
    </div>)}
    <footer className="kc-list-foot"><button type="button" onClick={() => ctx.dispatch({ type: 'showAllTools' })}>全部显示</button></footer>
  </div>
}

function MoveButtons({ index, count, onMove, label }: { index: number; count: number; onMove: (to: number) => void; label: string }) {
  return <span className="kc-move">
    <button type="button" aria-label={`${label}上移`} disabled={index === 0} onClick={() => onMove(index - 1)}>↑</button>
    <button type="button" aria-label={`${label}下移`} disabled={index === count - 1} onClick={() => onMove(index + 1)}>↓</button>
  </span>
}

function TemplatesTab({ ctx, book }: { ctx: PanelContext; book: TemplateBook }) {
  const names = Object.keys(book.items).sort((a, b) => a.localeCompare(b, 'zh-CN'))
  const [selected, setSelected] = useState<string | null>(ctx.instance.config.template)
  const [name, setName] = useState('')
  const [io, setIo] = useState('')
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const [confirming, setConfirming] = useState<'delete' | 'load' | null>(null)
  const chosen = selected && book.items[selected] ? selected : null
  const dirty = templateDirty(ctx.spec, book, ctx.instance.config)

  const run = (action: Extract<PanelAction, { type: 'template' }>) => {
    const result: ActionResult = ctx.dispatch(action)
    setMessage({ text: result.message ?? '完成', bad: !result.ok })
    setConfirming(null)
    return result
  }
  const load = () => {
    if (!chosen) return setMessage({ text: '先选中一个模板', bad: true })
    if (dirty && confirming !== 'load') { setConfirming('load'); return }
    run({ type: 'template', op: 'load', name: chosen })
  }
  const remove = () => {
    if (!chosen) return setMessage({ text: '先选中一个模板', bad: true })
    if (confirming !== 'delete') { setConfirming('delete'); return }
    if (run({ type: 'template', op: 'delete', name: chosen }).ok) setSelected(null)
  }
  const exportSelected = () => {
    if (!chosen) return setMessage({ text: '先选中一个模板', bad: true })
    const json = exportTemplate(ctx.spec, book, chosen)!
    setIo(json)
    try {
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `${ctx.spec.kind}-${chosen}.json`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch { /* 下载不可用时仍可从文本框复制 */ }
    setMessage({ text: `已导出 ${chosen}（下方文本可复制）`, bad: false })
  }
  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const text = await file.text()
    setIo(text)
    run({ type: 'template', op: 'import', json: text })
  }

  return <div className="kc-templates">
    <div className="kc-template-list" role="listbox" aria-label="模板">
      {names.length === 0 && <p className="kc-muted">暂无已保存的模板，输入名字后点「新建」创建第一个。</p>}
      {names.map((item) => <button type="button" role="option" key={item} aria-selected={chosen === item} onClick={() => { setSelected(item); setConfirming(null) }} onDoubleClick={() => { setSelected(item); run({ type: 'template', op: 'load', name: item }) }}>
        <span>{item}</span>
        {book.defaultName === item && <small title="新建面板默认套用">默认</small>}
        {ctx.instance.config.template === item && <small title="当前面板使用中">{dirty ? '使用中 ●' : '使用中'}</small>}
      </button>)}
    </div>
    <label className="kc-template-name">名字<input value={name} maxLength={64} placeholder="新建或重命名时填写" onChange={(event) => setName(event.target.value)} /></label>
    <div className="kc-template-actions">
      <button type="button" onClick={load}>{confirming === 'load' ? '丢弃更改并加载' : '加载'}</button>
      <button type="button" onClick={() => run({ type: 'template', op: 'reset' })}>重置</button>
      <button type="button" onClick={() => chosen ? run({ type: 'template', op: 'default', name: book.defaultName === chosen ? '' : chosen }) : setMessage({ text: '先选中一个模板', bad: true })}>{chosen && book.defaultName === chosen ? '取消默认' : '设为默认'}</button>
      <button type="button" onClick={() => { if (run({ type: 'template', op: 'add', name }).ok) { setSelected(name.trim()); setName('') } }}>新建</button>
      <button type="button" onClick={() => run({ type: 'template', op: 'save', name: chosen ?? undefined })}>保存</button>
      <button type="button" className={confirming === 'delete' ? 'is-danger' : ''} onClick={remove}>{confirming === 'delete' ? `确认删除 ${chosen}（不可撤销）` : '删除'}</button>
      <button type="button" onClick={() => { if (chosen && run({ type: 'template', op: 'rename', name: chosen, newName: name }).ok) { setSelected(name.trim()); setName('') } }}>重命名</button>
      <button type="button" onClick={exportSelected}>导出</button>
      <label className="kc-file-button">导入…<input type="file" accept="application/json,.json" onChange={(event) => { void importFile(event) }} /></label>
    </div>
    <textarea className="kc-template-io" aria-label="模板 JSON" value={io} placeholder="导出的模板 JSON 显示在这里；也可以粘贴 JSON 后点「从文本导入」。" onChange={(event) => setIo(event.target.value)} />
    <div className="kc-template-foot">
      <button type="button" disabled={!io.trim()} onClick={() => run({ type: 'template', op: 'import', json: io })}>从文本导入</button>
      {message && <span role="status" className={message.bad ? 'is-bad' : ''}>{message.text}</span>}
    </div>
  </div>
}
