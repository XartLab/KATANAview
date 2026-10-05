import { Menu } from '@base-ui/react/menu'
import { ArrowDown, ArrowUp, ChevronDown, RotateCcw } from 'lucide-react'
import { useState, type ChangeEvent } from 'react'
import { Button, Checkbox, IconButton, NumberInput, Select, Slider, TextInput, Toggle } from '../../ui/controls'
import { ConsoleDialog } from '../../ui/overlays'
import { orderedTools, resolveColumns } from './config'
import { MenuEntries } from './MenuEntries'
import { exportTemplate, templateDirty, type TemplateBook } from './templates'
import type { ActionResult, FieldSpec, MenuEntry, PanelAction, PanelContext } from './types'

// 唯一的面板设置窗。结构照 OpenMarket 高级设置 / TradingView 设置：左栏分节，右边字段（控件右对齐），每节可「重置」，改过的字段行尾出现单项恢复；
// 底部固定显示当前模板并给出模板快捷菜单（TradingView 的 Template ▾）。外观照组件卡（Overlays · Controls · Toggle）。
// 改动即时生效：所有修改都走 ctx.dispatch，和 Agent 走同一条通道。

export function SettingsDialog({ ctx, book, open, tab, onTab, onOpenChange, title }: {
  ctx: PanelContext
  book: TemplateBook
  open: boolean
  tab: string
  onTab: (tab: string) => void
  onOpenChange: (open: boolean) => void
  title: string
}) {
  const sections: (readonly [string, string])[] = [...ctx.spec.tabs]
  if (ctx.spec.columns?.length) sections.push(['columns', '列'])
  if (ctx.spec.tools?.length) sections.push(['toolbar', '工具条'])
  sections.push(['templates', '模板'])
  const current = sections.some(([id]) => id === tab) ? tab : sections[0][0]
  const currentName = sections.find(([id]) => id === current)?.[1] ?? ''
  const isFieldTab = ctx.spec.tabs.some(([id]) => id === current)
  const dirty = templateDirty(ctx.spec, book, ctx.instance.config)
  const templateLabel = ctx.instance.config.template ? `${ctx.instance.config.template}${dirty ? ' ●' : ''}` : '未命名'
  const names = Object.keys(book.items).sort((a, b) => a.localeCompare(b, 'zh-CN'))
  const templateMenu: MenuEntry[] = [
    { type: 'submenu', label: '应用', entries: names.length ? names.map((name): MenuEntry => ({ type: 'item', label: name, checked: ctx.instance.config.template === name, onSelect: () => ctx.dispatch({ type: 'template', op: 'load', name }) })) : [{ type: 'item', label: '暂无模板', disabled: true, onSelect: () => {} }] },
    { type: 'item', label: '保存到当前模板', disabled: !ctx.instance.config.template, onSelect: () => ctx.dispatch({ type: 'template', op: 'save' }) },
    { type: 'item', label: '另存为…', onSelect: () => onTab('templates') },
    { type: 'separator' },
    { type: 'item', label: '恢复出厂设置', onSelect: () => ctx.dispatch({ type: 'template', op: 'reset' }) },
  ]

  return <ConsoleDialog open={open} onOpenChange={onOpenChange} title={`${title} · 设置`} description="修改此面板的设置、列、工具条与模板。改动即时生效。"
    width={780} height={600} className="kc-settings"
    footer={<>
      <span className="kc-settings-template">模板：{templateLabel}</span>
      <Menu.Root modal={false}>
        <Menu.Trigger className="k-btn sm" aria-label="模板菜单">模板<ChevronDown /></Menu.Trigger>
        <Menu.Portal><Menu.Positioner className="kc-menu-positioner" side="top" align="start" sideOffset={4}>
          <Menu.Popup className="k-pop" aria-label="模板"><MenuEntries entries={templateMenu} /></Menu.Popup>
        </Menu.Positioner></Menu.Portal>
      </Menu.Root>
      <span className="k-spacer" />
      <Button variant="primary" onClick={() => onOpenChange(false)}>完成</Button>
    </>}>
    <div className="kc-settings-body">
      <nav className="kc-settings-nav" aria-label="设置分节">
        {sections.map(([id, label]) => <button type="button" key={id} aria-current={id === current ? 'true' : undefined} onClick={() => onTab(id)}>{label}</button>)}
      </nav>
      <section className="kc-settings-section" aria-label={currentName}>
        <header className="kc-settings-section-head">
          <span className="k-label">{currentName}</span>
          {isFieldTab && <button type="button" className="kc-section-reset" onClick={() => ctx.dispatch({ type: 'resetTab', tab: current })}><RotateCcw />重置</button>}
        </header>
        {isFieldTab && ctx.spec.fields.filter((field) => field.tab === current).map((field) => <FieldRow key={field.key} ctx={ctx} field={field} />)}
        {current === 'columns' && <ColumnsSection ctx={ctx} />}
        {current === 'toolbar' && <ToolbarSection ctx={ctx} />}
        {current === 'templates' && <TemplatesSection ctx={ctx} book={book} />}
      </section>
    </div>
  </ConsoleDialog>
}

function FieldRow({ ctx, field }: { ctx: PanelContext; field: FieldSpec }) {
  const value = ctx.settings[field.key]
  const overridden = field.key in ctx.instance.config.settings
  const set = (next: unknown) => ctx.dispatch({ type: 'set', key: field.key, value: next as never })
  let control
  switch (field.type) {
    case 'bool':
      control = <Toggle checked={value === true} onChange={set} label={field.label} />
      break
    case 'number': {
      const ranged = field.min !== undefined && field.max !== undefined && field.max - field.min <= 1000
      control = <span className="kc-field-number">
        {ranged && <Slider label={field.label} value={Number(value)} min={field.min!} max={field.max!} step={field.step} onValue={set} />}
        <NumberInput label={field.label} value={Number(value)} onValue={set} unit={field.unit} min={field.min} max={field.max} step={field.step} width={84} />
      </span>
      break
    }
    case 'enum':
      control = <Select label={field.label} value={String(value)} options={field.options} onValue={set} width={220} />
      break
    case 'multi': {
      const list = Array.isArray(value) ? value : []
      control = <span className="kc-field-multi" role="group" aria-label={field.label}>
        {field.options.map(([option, label]) => <Checkbox key={option} checked={list.includes(option)} onChange={(checked) => set(checked ? [...list, option] : list.filter((item) => item !== option))}>{label}</Checkbox>)}
      </span>
      break
    }
    case 'text':
      control = <TextInput aria-label={field.label} value={String(value)} maxLength={field.maxLength ?? 200} onChange={(event) => set(event.target.value)} />
      break
    case 'color':
      control = <span className="kc-field-color">
        <span className="k-help">{value ? String(value) : '主题色'}</span>
        <input type="color" aria-label={field.label} value={value ? String(value) : '#808080'} onChange={(event) => set(event.target.value)} />
      </span>
      break
  }
  return <div className="kc-field" title={field.tip}>
    <span className="kc-field-label">{field.label}{field.sync === 'interval' && <small>组内同步</small>}</span>
    <span className="kc-field-control">{control}</span>
    {overridden ? <IconButton label="恢复默认" onClick={() => ctx.dispatch({ type: 'set', key: field.key, value: field.default })}><RotateCcw /></IconButton> : <span aria-hidden="true" />}
  </div>
}

function MoveButtons({ index, count, onMove, label }: { index: number; count: number; onMove: (to: number) => void; label: string }) {
  return <span className="kc-move">
    <IconButton label={`${label}上移`} disabled={index === 0} onClick={() => onMove(index - 1)}><ArrowUp /></IconButton>
    <IconButton label={`${label}下移`} disabled={index === count - 1} onClick={() => onMove(index + 1)}><ArrowDown /></IconButton>
  </span>
}

function ColumnsSection({ ctx }: { ctx: PanelContext }) {
  const specs = ctx.spec.columns ?? []
  const columns = resolveColumns(specs, ctx.instance.config.columns)
  return <div className="kc-list-editor">
    <div className="kc-list-head"><span>显示</span><span>列</span><span>宽</span><span>顺序</span></div>
    {columns.map((column, index) => {
      const spec = specs.find((item) => item.id === column.id)!
      return <div className="kc-list-row" key={column.id}>
        <Checkbox checked={column.visible} disabled={spec.fixed} onChange={(checked) => ctx.dispatch({ type: 'column', id: column.id, visible: checked })} />
        <span>{spec.label}{spec.fixed && <small>固定</small>}</span>
        <NumberInput label={`${spec.label}宽度`} value={column.width} min={24} max={480} onValue={(width) => ctx.dispatch({ type: 'column', id: column.id, width })} width={64} unit="px" />
        <MoveButtons index={index} count={columns.length} onMove={(to) => ctx.dispatch({ type: 'moveColumn', id: column.id, to })} label={spec.label} />
      </div>
    })}
  </div>
}

function ToolbarSection({ ctx }: { ctx: PanelContext }) {
  const entries = orderedTools(ctx.spec.tools ?? [], ctx.instance.config.toolbar)
  return <div className="kc-list-editor">
    <div className="kc-list-head"><span>显示</span><span>工具</span><span>位置</span><span>顺序</span></div>
    {entries.map(({ tool, hidden }, index) => <div className="kc-list-row" key={tool.id}>
      <Checkbox checked={!hidden} disabled={tool.keep} onChange={(checked) => ctx.dispatch({ type: 'tool', id: tool.id, hidden: !checked })} />
      <span>{tool.label}{tool.keep && <small>常驻</small>}</span>
      <span className="kc-muted">{tool.side === 'left' ? '左组' : '右组'}</span>
      <MoveButtons index={index} count={entries.length} onMove={(to) => ctx.dispatch({ type: 'moveTool', id: tool.id, to })} label={tool.label} />
    </div>)}
    <footer className="kc-list-foot"><Button size="sm" onClick={() => ctx.dispatch({ type: 'showAllTools' })}>全部显示</Button></footer>
  </div>
}

/** 模板九动作照 ATAS Templates：加载 · 重置 · 设为默认 · 新建 · 保存 · 删除 · 重命名 · 导出 · 导入。 */
function TemplatesSection({ ctx, book }: { ctx: PanelContext; book: TemplateBook }) {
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
  const need = () => setMessage({ text: '先选中一个模板', bad: true })
  const load = () => {
    if (!chosen) return need()
    if (dirty && confirming !== 'load') { setConfirming('load'); return }
    run({ type: 'template', op: 'load', name: chosen })
  }
  const remove = () => {
    if (!chosen) return need()
    if (confirming !== 'delete') { setConfirming('delete'); return }
    if (run({ type: 'template', op: 'delete', name: chosen }).ok) setSelected(null)
  }
  const exportSelected = () => {
    if (!chosen) return need()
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
    <TextInput aria-label="模板名字" placeholder="新建或重命名时填写名字" value={name} maxLength={64} onChange={(event) => setName(event.target.value)} />
    <div className="kc-template-actions">
      <Button size="sm" onClick={load}>{confirming === 'load' ? '丢弃更改并加载' : '加载'}</Button>
      <Button size="sm" onClick={() => run({ type: 'template', op: 'reset' })}>重置</Button>
      <Button size="sm" onClick={() => chosen ? run({ type: 'template', op: 'default', name: book.defaultName === chosen ? '' : chosen }) : need()}>{chosen && book.defaultName === chosen ? '取消默认' : '设为默认'}</Button>
      <Button size="sm" onClick={() => { if (run({ type: 'template', op: 'add', name }).ok) { setSelected(name.trim()); setName('') } }}>新建</Button>
      <Button size="sm" onClick={() => run({ type: 'template', op: 'save', name: chosen ?? undefined })}>保存</Button>
      <Button size="sm" variant={confirming === 'delete' ? 'danger' : undefined} onClick={remove}>{confirming === 'delete' ? `确认删除 ${chosen}（不可撤销）` : '删除'}</Button>
      <Button size="sm" onClick={() => { if (chosen && run({ type: 'template', op: 'rename', name: chosen, newName: name }).ok) { setSelected(name.trim()); setName('') } }}>重命名</Button>
      <Button size="sm" onClick={exportSelected}>导出</Button>
      <label className="k-btn sm kc-file-button">导入…<input type="file" accept="application/json,.json" onChange={(event) => { void importFile(event) }} /></label>
    </div>
    <textarea className="kc-template-io" aria-label="模板 JSON" value={io} placeholder="导出的模板 JSON 显示在这里；也可以粘贴 JSON 后点「从文本导入」。" onChange={(event) => setIo(event.target.value)} />
    <div className="kc-template-foot">
      <Button size="sm" disabled={!io.trim()} onClick={() => run({ type: 'template', op: 'import', json: io })}>从文本导入</Button>
      {message && <span role="status" className={message.bad ? 'is-bad' : ''}>{message.text}</span>}
    </div>
  </div>
}
