// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { i18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Check, Download, Pencil, RotateCcw, Star, Trash2, Upload, X } from 'lucide-react'
import { useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { Button, buttonClass } from '../../../ui/Button'
import { IconButton } from '../../../ui/IconButton'
import { TextInput } from '../../../ui/TextInput'
import { ConsoleDialog } from '../../../ui/ConsoleDialog'
import { Led } from '../../../ui/Led'
import { exportTemplate, templateDirty } from './templates'
import type { ActionResult, MenuEntry, PanelAction, PanelContext } from '../types'

// 模板照 OpenMarket / TradingView 的做法放在设置外面：工具条「模板」菜单（应用 / 保存 / 另存为 / 默认 / 出厂 / 管理）
// + 模板管理窗。管理窗是一张列表：点行就应用，行尾悬停出现 默认 / 改名 / 导出 / 删除；ATAS 九动作都在，但不再是一排按钮。

/** 工具条与右键菜单共用的模板菜单。 */
export function templateEntries(ctx: PanelContext): MenuEntry[] {
  const book = ctx.templates
  const current = ctx.instance.config.template
  const dirty = templateDirty(ctx.spec, book, ctx.instance.config)
  const names = Object.keys(book.items).sort((a, b) => a.localeCompare(b, 'zh-CN'))
  const isDefault = current !== null && book.defaultName === current
  return [
    ...(names.length
      ? names.map((name): MenuEntry => ({
          type: 'item',
          label: name,
          hint: book.defaultName === name ? i18n._(msg`默认`) : undefined,
          checked: current === name,
          onSelect: () => ctx.dispatch({ type: 'template', op: 'load', name }),
        }))
      : [{ type: 'item', label: i18n._(msg`还没有模板`), disabled: true, onSelect: () => {} } satisfies MenuEntry]),
    { type: 'separator' },
    {
      type: 'item',
      label: current ? i18n._(msg`保存到「${current}」${dirty ? ' ●' : ''}`) : i18n._(msg`保存到当前模板`),
      disabled: !current,
      onSelect: () => ctx.dispatch({ type: 'template', op: 'save' }),
    },
    { type: 'item', label: i18n._(msg`另存为新模板…`), onSelect: () => ctx.openTemplates() },
    {
      type: 'item',
      label: isDefault ? i18n._(msg`取消新建面板默认`) : i18n._(msg`设为新建面板默认`),
      disabled: !current,
      onSelect: () => ctx.dispatch({ type: 'template', op: 'default', name: isDefault ? '' : (current ?? '') }),
    },
    { type: 'item', label: i18n._(msg`恢复出厂设置`), onSelect: () => ctx.dispatch({ type: 'template', op: 'reset' }) },
    { type: 'separator' },
    { type: 'item', label: i18n._(msg`管理模板…`), onSelect: () => ctx.openTemplates() },
  ]
}

export function TemplatesDialog({
  ctx,
  open,
  onOpenChange,
  title,
}: {
  ctx: PanelContext
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
}) {
  const { t } = useLingui()
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t`${title} · 模板`}
      description={t({
        message: '这类面板的模板：点一行应用；行尾可设为默认、改名、导出、删除；底部导入或恢复出厂。',
        context: 'tooltip',
      })}
      width={520}
      height={520}
      className="kc-templates-dialog"
      footer={<Button onClick={() => onOpenChange(false)}>{t`完成`}</Button>}
    >
      <TemplateManager ctx={ctx} />
    </ConsoleDialog>
  )
}

type Pending = { name: string; kind: 'load' | 'delete' } | null

function TemplateManager({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const book = ctx.templates
  const current = ctx.instance.config.template
  const names = Object.keys(book.items).sort((a, b) => a.localeCompare(b, 'zh-CN'))
  const dirty = templateDirty(ctx.spec, book, ctx.instance.config)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState<{ name: string; value: string } | null>(null)
  const [pending, setPending] = useState<Pending>(null)
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)

  const run = (action: Extract<PanelAction, { type: 'template' }>) => {
    const result: ActionResult = ctx.dispatch(action)
    setMessage({ text: result.message ?? t`完成`, bad: !result.ok })
    setPending(null)
    return result
  }
  const create = () => {
    if (run({ type: 'template', op: 'add', name: draft }).ok) setDraft('')
  }
  const load = (name: string) => {
    if (name === current && !dirty) return
    if (dirty && !(pending?.kind === 'load' && pending.name === name)) {
      setPending({ name, kind: 'load' })
      return
    }
    run({ type: 'template', op: 'load', name })
  }
  const rename = () => {
    if (!editing) return
    if (
      editing.value.trim() === editing.name ||
      run({ type: 'template', op: 'rename', name: editing.name, newName: editing.value }).ok
    )
      setEditing(null)
  }
  const exportOne = (name: string) => {
    const json = exportTemplate(ctx.spec, book, name)
    if (!json) return
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${ctx.spec.kind}-${name}.json`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setMessage({ text: t`已导出 ${name}`, bad: false })
  }
  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) run({ type: 'template', op: 'import', json: await file.text() })
  }
  const onDraftKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') create()
  }
  const onEditKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') rename()
    if (event.key === 'Escape') {
      event.stopPropagation()
      setEditing(null)
    }
  }

  return (
    <div className="kc-tm">
      <div className="kc-tm-new">
        <TextInput
          aria-label={t`新模板名字`}
          placeholder={t`把当前设置存成新模板…`}
          value={draft}
          maxLength={64}
          autoFocus
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onDraftKey}
        />
        <Button variant="primary" disabled={!draft.trim()} onClick={create}>
          {t`保存为新模板`}
        </Button>
      </div>
      <div className="k-label kc-tm-head">
        {t`已保存`}
        <span>{names.length}</span>
      </div>
      <div className="kc-tm-list" role="list" aria-label={t`模板`}>
        {names.length === 0 && <p className="kc-tm-empty">{t`还没有模板。填个名字，把当前设置存成第一个。`}</p>}
        {names.map((name) => {
          const using = current === name
          const isDefault = book.defaultName === name
          if (editing?.name === name)
            return (
              <div role="listitem" key={name} className="kc-tm-row is-editing">
                <TextInput
                  aria-label={t`新名字：${name}`}
                  value={editing.value}
                  maxLength={64}
                  autoFocus
                  onChange={(event) => setEditing({ name, value: event.target.value })}
                  onKeyDown={onEditKey}
                />
                <IconButton label={t`确认改名`} onClick={rename}>
                  <Check />
                </IconButton>
                <IconButton label={t`取消改名`} onClick={() => setEditing(null)}>
                  <X />
                </IconButton>
              </div>
            )
          if (pending?.name === name)
            return (
              <div
                role="listitem"
                key={name}
                className={`kc-tm-row is-confirm${pending.kind === 'delete' ? ' is-danger' : ''}`}
              >
                <span className="kc-tm-ask">
                  {pending.kind === 'delete'
                    ? t`删除「${name}」？不可撤销。`
                    : t`当前更改没保存，丢弃并应用「${name}」？`}
                </span>
                <Button
                  size="sm"
                  variant={pending.kind === 'delete' ? 'danger' : 'primary'}
                  onClick={() =>
                    pending.kind === 'delete'
                      ? run({ type: 'template', op: 'delete', name })
                      : run({ type: 'template', op: 'load', name })
                  }
                >
                  {pending.kind === 'delete' ? t`删除` : t`丢弃并应用`}
                </Button>
                <Button size="sm" onClick={() => setPending(null)}>
                  {t`取消`}
                </Button>
              </div>
            )
          return (
            <div role="listitem" key={name} className={`kc-tm-row${using ? ' is-current' : ''}`}>
              <Button
                variant="ghost"
                className="kc-tm-main"
                title={
                  using
                    ? t({ message: `当前面板正在用`, context: 'tooltip' })
                    : t({ message: `应用「${name}」`, context: 'tooltip' })
                }
                onClick={() => load(name)}
              >
                {using ? (
                  <Led state={dirty ? 'warn' : 'on'} label={dirty ? t`使用中，有未保存更改` : t`使用中`} />
                ) : (
                  <span className="kc-tm-dot" />
                )}
                <b>{name}</b>
                {using && <small>{dirty ? t`使用中 · 有更改` : t`使用中`}</small>}
                {isDefault && <small className="kc-tm-default">{t`新建默认`}</small>}
              </Button>
              <span className="kc-tm-actions">
                {using && dirty && (
                  <Button size="sm" onClick={() => run({ type: 'template', op: 'save', name })}>
                    {t`保存更改`}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  className={`kc-ib-star${isDefault ? ' is-on' : ''}`}
                  aria-pressed={isDefault}
                  aria-label={isDefault ? t`取消新建默认：${name}` : t`设为新建面板默认：${name}`}
                  title={
                    isDefault
                      ? t({ message: `取消新建面板默认`, context: 'tooltip' })
                      : t({ message: `设为新建面板默认`, context: 'tooltip' })
                  }
                  onClick={() => run({ type: 'template', op: 'default', name: isDefault ? '' : name })}
                >
                  <Star />
                </Button>
                <IconButton
                  label={t`改名：${name}`}
                  title={t({ message: `改名`, context: 'tooltip' })}
                  onClick={() => {
                    setPending(null)
                    setEditing({ name, value: name })
                  }}
                >
                  <Pencil />
                </IconButton>
                <IconButton
                  label={t`导出：${name}`}
                  title={t({ message: `导出为文件`, context: 'tooltip' })}
                  onClick={() => exportOne(name)}
                >
                  <Download />
                </IconButton>
                <IconButton
                  label={t`删除：${name}`}
                  title={t({ message: `删除`, context: 'tooltip' })}
                  onClick={() => {
                    setEditing(null)
                    setPending({ name, kind: 'delete' })
                  }}
                >
                  <Trash2 />
                </IconButton>
              </span>
            </div>
          )
        })}
      </div>
      <div className="kc-tm-foot">
        <label className={buttonClass({ size: 'sm', className: 'kc-file-button' })}>
          <Upload />
          {t`导入…`}
          <input
            type="file"
            accept="application/json,.json"
            aria-label={t`导入模板文件`}
            onChange={(event) => {
              void importFile(event)
            }}
          />
        </label>
        <Button size="sm" onClick={() => run({ type: 'template', op: 'reset' })}>
          <RotateCcw />
          {t`恢复出厂设置`}
        </Button>
        {message && (
          <span role="status" className={message.bad ? 'is-bad' : ''}>
            {message.text}
          </span>
        )}
      </div>
    </div>
  )
}
