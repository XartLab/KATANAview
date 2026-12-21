// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef } from '@katanaview/market/catalog'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useId, useState, type FormEvent } from 'react'
import { MAX_TEMPLATE_NAME, type ReplayTemplate } from '../../../connections/sources/replay'
import { Button } from '../../../ui/Button'
import { ConsoleDialog } from '../../../ui/ConsoleDialog'
import { TextInput } from '../../../ui/TextInput'
import { usePanelHost } from '../../kit/host'
import type { PanelDialogProps } from '../../kit/types'
import { useChartZone } from '../../kit/drawing/chart-zone'
import { clockText, speedText } from './replay'
import { startTemplate, templateAt, templateOf } from './replay-session'
import { parseInterval, shortLabel } from '../timeframe/timeframes'

// 回放模板（#163，照 ATAS Market Replay 的模板：把一段回放的设置存下来，以后点一下从头再练；ATAS 的原文未读到，待核对）。
// 回放中可以把现在这段存成模板，图上右键「存成回放模板…」把那根柱当起点存（照 ATAS 8.0.13；都要起名字，同名的替换）；下面列着存过的模板，点「从头开始」换成模板的品种、周期、范围、
// 回放周期与速度，从起点开始，暂停着。模板跟账户走（个人偏好），不属于哪个工作区；回放交易不跟着模板走，要练交易就在回放里另开。

export function ReplayTemplatesDialog({ ctx, open, onClose, params }: PanelDialogProps) {
  // 每次打开都从头来（换 key 重建表单，名字框重新填默认名）。
  const [session, setSession] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setSession(session + 1)
  }
  return <TemplatesForm key={session} ctx={ctx} open={open} onClose={onClose} params={params} />
}

/** 右键「存成回放模板…」传进来的起点（那根柱的开盘时间）；从控制条打开的没有。 */
const startOf = (params: unknown): number | null => {
  const start = (params as { start?: unknown } | undefined)?.start
  return typeof start === 'number' && Number.isFinite(start) ? start : null
}

function TemplatesForm({ ctx, open, onClose, params }: PanelDialogProps) {
  const { t } = useLingui()
  const host = usePanelHost()
  const templates = useSelector(host.store, (state) => state.prefs.replayTemplates)
  const zone = useChartZone(ctx)
  const formId = useId()
  // 要存的那一段：右键传了起点就是那根柱，不然是打开这一刻的回放（存的是起点，不随播放变）；都没有就只能从模板开始。
  const point = startOf(params)
  const [draft] = useState(() => (point === null ? templateOf(ctx, '') : templateAt(ctx, host, '', point)))
  const [name, setName] = useState(() => (draft ? defaultName(draft, zone) : ''))
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(() =>
    point !== null && draft === null
      ? { text: t`这根柱存不成模板：起点要早于最新一根 K 线，数据源也要连着。`, bad: true }
      : null,
  )
  const describe = (template: ReplayTemplate) => {
    const timeframe = timeframeText(template.timeframe)
    const start = clockText(template.start, zone)
    const speed = speedText(template.speed)
    const code = parseSymbolRef(template.symbol).code
    return template.scope === 'all'
      ? t`${code} · ${timeframe} · 从 ${start} · ${speed} · 全部图表`
      : t`${code} · ${timeframe} · 从 ${start} · ${speed}`
  }

  const save = (event: FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!draft) return
    if (trimmed === '') return setMessage({ text: t`给模板起个名字`, bad: true })
    const replaced = templates.some((item) => item.name === trimmed)
    const result = host.saveReplayTemplate({ ...draft, name: trimmed })
    if (!result.ok) return setMessage({ text: result.message ?? t`没存上`, bad: true })
    setMessage({ text: replaced ? t`已替换「${trimmed}」` : t`已存为「${trimmed}」`, bad: false })
  }

  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`回放模板`}
      description={t`存下一段回放的品种、周期、起点、回放周期与速度，以后从起点再练一遍。`}
      width={500}
      footer={<Button onClick={onClose}>{t`关闭`}</Button>}
    >
      <div className="k-dlg-body kc-replay-templates">
        {draft && (
          <form id={formId} className="kc-goto-row" noValidate onSubmit={save}>
            <TextInput
              aria-label={t`模板名字`}
              autoFocus
              className="kc-replay-template-name"
              maxLength={MAX_TEMPLATE_NAME}
              value={name}
              onChange={(event) => {
                setName(event.target.value)
                setMessage(null)
              }}
            />
            <Button type="submit" variant="primary">
              {t`存成模板`}
            </Button>
          </form>
        )}
        {draft && <p className="kc-goto-help">{describe({ ...draft, name })}</p>}
        <p className={`kc-goto-message${message?.bad ? ' is-bad' : ''}`} role="alert">
          {message?.text ?? ''}
        </p>
        {templates.length === 0 ? (
          <p className="kc-goto-help" data-testid="replay-templates-empty">
            {draft ? t`还没有模板：给现在这段回放起个名字存下来。` : t`还没有模板：开始一段回放后在这里存。`}
          </p>
        ) : (
          <ul className="kc-replay-template-list" aria-label={t`存过的回放模板`}>
            {templates.map((template) => (
              <li key={template.name} className="kc-replay-template">
                <span className="kc-replay-template-text">
                  <span className="kc-replay-template-title">{template.name}</span>
                  <span className="kc-goto-help">{describe(template)}</span>
                </span>
                <Button
                  size="sm"
                  aria-label={t`从头开始「${template.name}」`}
                  onClick={() => {
                    startTemplate(ctx, host, template)
                    onClose()
                  }}
                >
                  {t`从头开始`}
                </Button>
                <Button
                  size="sm"
                  aria-label={t`删除「${template.name}」`}
                  onClick={() => host.removeReplayTemplate(template.name)}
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

const timeframeText = (key: string): string => {
  const interval = parseInterval(key)
  return interval ? shortLabel(interval) : key
}

/** 默认名：品种、周期、起点（用户多半就这样认一段回放）。 */
const defaultName = (template: ReplayTemplate, zone: Parameters<typeof clockText>[1]): string =>
  `${parseSymbolRef(template.symbol).code} ${timeframeText(template.timeframe)} ${clockText(template.start, zone)}`.slice(
    0,
    MAX_TEMPLATE_NAME,
  )
