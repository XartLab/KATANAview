// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useId, useState, type FormEvent } from 'react'
import { MAX_COUNT, MAX_MY_TOOL_NAME, MIN_COUNT, myToolName, toolParams, type MyTool } from '../../analysis/tools'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { NumberInput } from '../../ui/NumberInput'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import type { PanelDialogProps } from '../kit/types'
import { intervals } from './intervals'

// 我的工具（#445，决策记录 0030 第 2 条）：改名、改参数（周期与根数的默认值，加上定义数据模型里的参数）、删除。
// 参数就是数据模型里的默认值，在这个小对话框里填；不做可视化的组件编辑器。

const askedOf = (params: unknown): { id: string; mode: 'edit' | 'delete' } | null => {
  const given = params as { id?: unknown; mode?: unknown } | undefined
  return typeof given?.id === 'string' ? { id: given.id, mode: given.mode === 'delete' ? 'delete' : 'edit' } : null
}

export function MyToolDialog({ ctx, open, onClose, params }: PanelDialogProps) {
  // 每次打开都从头来（换 key 重建表单，输入框重新取存着的值）。
  const [session, setSession] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setSession(session + 1)
  }
  return <MyToolForm key={session} ctx={ctx} open={open} onClose={onClose} params={params} />
}

function MyToolForm({ ctx, open, onClose, params }: PanelDialogProps) {
  const { t } = useLingui()
  const host = usePanelHost()
  const tools = useSelector(host.store, (state) => state.prefs.myTools)
  const asked = askedOf(params)
  const tool = tools.find((item) => item.id === asked?.id) ?? null
  return (
    <ConsoleDialog
      open={open && tool !== null}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={asked?.mode === 'delete' ? t`删除我的工具` : t`改名与参数`}
      description={t`我的工具存在个人偏好里，跟账户走，不属于哪个工作区。`}
      width={460}
    >
      {tool && asked?.mode === 'delete' ? (
        <DeleteBody tool={tool} onClose={onClose} />
      ) : tool ? (
        <EditBody tool={tool} ctx={ctx} onClose={onClose} />
      ) : null}
    </ConsoleDialog>
  )
}

type BodyProps = { tool: MyTool; ctx: PanelDialogProps['ctx']; onClose: () => void }

function DeleteBody({ tool, onClose }: Omit<BodyProps, 'ctx'>) {
  const { t } = useLingui()
  const host = usePanelHost()
  return (
    <div className="k-dlg-body">
      <p>{t`删掉「${myToolName(tool)}」？用着它的分析组件会停在「这份我的工具已经删了」，要在工具条上换一份。`}</p>
      <div className="kc-goto-row">
        <Button onClick={onClose}>{t`取消`}</Button>
        <Button
          variant="primary"
          onClick={() => {
            host.myToolAction({ type: 'delete', id: tool.id })
            onClose()
          }}
        >
          {t`删除`}
        </Button>
      </div>
    </div>
  )
}

function EditBody({ tool, ctx, onClose }: BodyProps) {
  const { t } = useLingui()
  const host = usePanelHost()
  const formId = useId()
  const [name, setName] = useState(myToolName(tool))
  const [interval, setInterval] = useState(tool.interval)
  const [count, setCount] = useState(tool.count)
  const own = toolParams(tool.definition)
  const [model, setModel] = useState<Record<string, string | number>>(() => Object.fromEntries(own))
  const [message, setMessage] = useState<string | null>(null)

  const save = (event: FormEvent) => {
    event.preventDefault()
    if (name.trim() !== myToolName(tool)) {
      const renamed = host.myToolAction({ type: 'rename', id: tool.id, name })
      if (!renamed.ok) return setMessage(renamed.message ?? t`没存上`)
    }
    const changed = Object.fromEntries(
      own.filter(([key, value]) => model[key] !== value).map(([key]) => [key, model[key]]),
    )
    const saved = host.myToolAction({ type: 'params', id: tool.id, interval, count, model: changed })
    if (!saved.ok) return setMessage(saved.message ?? t`没存上`)
    // 正用着这份工具的面板跟着换到新的默认周期与根数
    if (String(ctx.settings.tool) === tool.id) {
      ctx.dispatch({ type: 'set', key: 'interval', value: interval })
      ctx.dispatch({ type: 'set', key: 'count', value: count })
    }
    onClose()
  }

  return (
    <div className="k-dlg-body">
      <form id={formId} className="kc-my-tool-form" noValidate onSubmit={save}>
        <label className="kc-my-tool-row">
          <span>{t`名字`}</span>
          <TextInput
            aria-label={t`名字`}
            autoFocus
            maxLength={MAX_MY_TOOL_NAME}
            value={name}
            onChange={(event) => {
              setName(event.target.value)
              setMessage(null)
            }}
          />
        </label>
        <div className="kc-my-tool-row">
          <span>{t`周期`}</span>
          <Select label={t`周期`} value={interval} options={intervals()} onValue={setInterval} width={120} />
        </div>
        <div className="kc-my-tool-row">
          <span>{t`根数`}</span>
          <NumberInput label={t`根数`} value={count} onValue={setCount} min={MIN_COUNT} max={MAX_COUNT} step={10} />
        </div>
        {own.map(([key, value]) => (
          <div className="kc-my-tool-row" key={key}>
            <span>{key}</span>
            {typeof value === 'number' ? (
              <NumberInput
                label={key}
                value={Number(model[key])}
                onValue={(next) => setModel((current) => ({ ...current, [key]: next }))}
              />
            ) : (
              <TextInput
                aria-label={key}
                value={String(model[key])}
                onChange={(event) => setModel((current) => ({ ...current, [key]: event.target.value }))}
              />
            )}
          </div>
        ))}
        <p className={`kc-goto-message${message ? ' is-bad' : ''}`} role="alert">
          {message ?? ''}
        </p>
        <div className="kc-goto-row">
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button type="submit" variant="primary">
            {t`保存`}
          </Button>
        </div>
      </form>
    </div>
  )
}
