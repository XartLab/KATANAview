// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState, type FormEvent } from 'react'
import { Button } from '../../../ui/Button'
import { ConsoleDialog } from '../../../ui/ConsoleDialog'
import { TextInput } from '../../../ui/TextInput'
import { usePanelHost } from '../../kit/host'
import { MAX_INDICATOR_TEMPLATE_NAME, templateLayers, type TemplateLayer } from '../../kit/settings/indicator-templates'
import type { PanelDialogProps } from '../../kit/types'

// 指标模板（#699，照 TradingView 顶栏的 Indicator templates：存一组指标与参数，在别的图上一键套用；规则见 kit/indicator-templates.ts）。
// 上面给图上现在的指标起名字存下来（同名的替换），下面列着存过的模板：「套用」换掉这张图的指标，「删除」从偏好里删掉。

export function IndicatorTemplatesDialog({ ctx, open, onClose }: PanelDialogProps) {
  // 每次打开都从头来（换 key 重建表单，名字框与提示清空）。
  const [session, setSession] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setSession(session + 1)
  }
  return <TemplatesForm key={session} ctx={ctx} open={open} onClose={onClose} />
}

function TemplatesForm({ ctx, open, onClose }: PanelDialogProps) {
  const { t } = useLingui()
  const host = usePanelHost()
  const templates = useSelector(host.store, (state) => state.prefs.indicatorTemplates)
  const [name, setName] = useState('')
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const isIndicator = ctx.spec.indicatorLayers ?? (() => false)
  const current = templateLayers(ctx.instance.config.layers, isIndicator)
  const describe = (layers: readonly TemplateLayer[]) =>
    layers.map((layer) => ctx.spec.layerName?.({ ...layer, id: '' }) ?? layer.ref).join(' + ')

  const save = (event: FormEvent) => {
    event.preventDefault()
    const result = ctx.dispatch({ type: 'indicatorTemplate', op: 'save', name })
    setMessage({ text: result.message ?? t`已存`, bad: !result.ok })
    if (result.ok) setName('')
  }

  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`指标模板`}
      description={t`把图上的指标与参数存成模板，在别的图上一键套用；不存品种和画图。`}
      width={500}
      footer={<Button onClick={onClose}>{t`关闭`}</Button>}
    >
      <div className="k-dlg-body kc-replay-templates">
        <form className="kc-goto-row" noValidate onSubmit={save}>
          <TextInput
            aria-label={t`模板名字`}
            autoFocus
            className="kc-replay-template-name"
            maxLength={MAX_INDICATOR_TEMPLATE_NAME}
            placeholder={current.length ? describe(current) : t`图上还没有指标`}
            value={name}
            disabled={current.length === 0}
            onChange={(event) => {
              setName(event.target.value)
              setMessage(null)
            }}
          />
          <Button type="submit" variant="primary" disabled={current.length === 0 || name.trim() === ''}>
            {t`存成模板`}
          </Button>
        </form>
        <p className={`kc-goto-message${message?.bad ? ' is-bad' : ''}`} role="alert">
          {message?.text ?? ''}
        </p>
        {templates.length === 0 ? (
          <p className="kc-goto-help">{t`还没有指标模板：在图上加好指标后在这里存。`}</p>
        ) : (
          <ul className="kc-replay-template-list" aria-label={t`存过的指标模板`}>
            {templates.map((template) => (
              <li key={template.name} className="kc-replay-template">
                <span className="kc-replay-template-text">
                  <span className="kc-replay-template-title">{template.name}</span>
                  <span className="kc-goto-help">{describe(template.layers)}</span>
                </span>
                <Button
                  size="sm"
                  aria-label={t`套用「${template.name}」`}
                  onClick={() => {
                    const result = ctx.dispatch({ type: 'indicatorTemplate', op: 'apply', name: template.name })
                    if (result.ok) onClose()
                    else setMessage({ text: result.message, bad: true })
                  }}
                >
                  {t`套用`}
                </Button>
                <Button
                  size="sm"
                  aria-label={t`删除「${template.name}」`}
                  onClick={() => ctx.dispatch({ type: 'indicatorTemplate', op: 'delete', name: template.name })}
                >
                  {t`删除`}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </ConsoleDialog>
  )
}
