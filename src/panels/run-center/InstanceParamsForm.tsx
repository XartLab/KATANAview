// SPDX-License-Identifier: AGPL-3.0-only
import { oldCodeNotice } from '../../connections/service/engine'
import { Trans, useLingui } from '@lingui/react/macro'
import type { ParamProperty } from '@katanaview/market/wire/engine-params'
import { useState } from 'react'
import type { EngineStore } from '../../connections/service/engine'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import {
  enumLabel,
  changedParams,
  initialDraft,
  paramErrors,
  paramLabel,
  paramText,
  type InstanceRow,
  type ParamDraft,
} from './run-center-model'

// 实例的参数表单（#1478，ADR 0042 第 3 条）：按策略库条目的 params_schema 生成。number、integer 是文字框（不夹进范围：越界要让服务说出来，
// 写在字段下面），上下限写在标签旁；enum 下拉，boolean 勾选，string 文字框；title 是标签，description 是悬停说明。
// 实例不在暂停时只读，写明「暂停后才能改」。提交走 engine.instance.setParams；改实盘实例的参数先确认。

const rangeText = (property: ParamProperty): string | null => {
  const { minimum, maximum } = property
  if (minimum !== undefined && maximum !== undefined) return `${minimum} – ${maximum}`
  if (minimum !== undefined) return `≥ ${minimum}`
  if (maximum !== undefined) return `≤ ${maximum}`
  return null
}

export function InstanceParamsForm({ row, live, store }: { row: InstanceRow; live: boolean; store: EngineStore }) {
  const { t } = useLingui()
  const { instance, schema } = row
  const [draft, setDraft] = useState<Record<string, ParamDraft>>(() =>
    schema ? initialDraft(schema, instance.params) : {},
  )
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)
  const [confirming, setConfirming] = useState<Record<string, number | string | boolean> | null>(null)
  const [busy, setBusy] = useState(false)
  // 引擎发回新的参数（保存成功、或别处改了）：草稿换成新值，但提示（「参数已保存」）留着，所以不靠换 key 重建整张表单。
  const paramsKey = JSON.stringify(instance.params)
  const [seen, setSeen] = useState(paramsKey)
  if (seen !== paramsKey) {
    setSeen(paramsKey)
    if (schema) setDraft(initialDraft(schema, instance.params))
  }
  if (row.outdated) return <p className="kc-run-note-inline is-warn">{oldCodeNotice()}</p>
  if (!schema) return <p className="kc-run-empty">{t`这个实例对应的策略库条目没有参数说明，改不了参数。`}</p>
  const editable = instance.state === 'paused'
  const entries = Object.entries(schema.properties)
  const { values, errors: draftErrors } = changedParams(schema, instance.params, draft)
  const dirty = Object.keys(values).length > 0 || Object.keys(draftErrors).length > 0

  const change = (key: string, value: unknown) => {
    const label = schema.properties[key]?.title ?? key
    const from = paramText(instance.params[key] ?? '—')
    const to = paramText(value)
    return t`${label}：${from} → ${to}`
  }
  const send = async (changes: Record<string, number | string | boolean>) => {
    setBusy(true)
    setNotice(null)
    const result = await store.setParams(instance.id, changes)
    setBusy(false)
    if (result.ok) {
      setErrors({})
      setNotice({ ok: true, text: t`参数已保存` })
      return
    }
    if ('error' in result && result.error === 'invalid_params') {
      const byField = paramErrors(result.message)
      setErrors(byField)
      if (Object.keys(byField).length === 0) setNotice({ ok: false, text: result.message })
      return
    }
    setErrors({})
    setNotice({
      ok: false,
      text: 'error' in result && result.error === 'not_paused' ? t`暂停后才能改` : result.message,
    })
  }
  const submit = () => {
    if (Object.keys(draftErrors).length > 0) return setErrors(draftErrors)
    setErrors({})
    if (live) return setConfirming(values)
    void send(values)
  }
  const setField = (key: string, value: ParamDraft) => {
    setDraft((old) => ({ ...old, [key]: value }))
    setErrors((old) => (key in old ? Object.fromEntries(Object.entries(old).filter(([name]) => name !== key)) : old))
    setNotice(null)
  }

  return (
    <form
      className="kc-run-params"
      aria-label={t`${instance.id} 的参数`}
      onSubmit={(event) => {
        event.preventDefault()
        if (editable && dirty && !busy) submit()
      }}
    >
      {!editable && (
        <p className="kc-run-note-inline" role="status">
          {t`暂停后才能改`}
        </p>
      )}
      <div className="kc-run-fields">
        {entries.map(([key, property]) => {
          const label = paramLabel(key, property)
          const range = rangeText(property)
          const error = errors[key] ?? draftErrors[key]
          const value = draft[key]
          return (
            <div key={key} className="kc-run-field" title={property.description}>
              {property.type === 'boolean' ? (
                <Checkbox checked={value === true} disabled={!editable} onChange={(next) => setField(key, next)}>
                  {label}
                </Checkbox>
              ) : (
                <label>
                  <span>
                    {label}
                    {range && <em className="kc-run-range">{range}</em>}
                  </span>
                  {property.enum ? (
                    <Select
                      label={label}
                      value={typeof value === 'string' ? value : null}
                      options={property.enum.map((option) => [String(option), enumLabel(String(option))] as const)}
                      disabled={!editable}
                      onValue={(next) => setField(key, next)}
                    />
                  ) : (
                    <TextInput
                      aria-label={label}
                      aria-invalid={error ? true : undefined}
                      inputMode={property.type === 'string' ? undefined : 'decimal'}
                      value={typeof value === 'string' ? value : ''}
                      disabled={!editable}
                      autoComplete="off"
                      onChange={(event) => setField(key, event.target.value)}
                    />
                  )}
                </label>
              )}
              {error && (
                <p className="kc-run-field-error" role="alert">
                  {error}
                </p>
              )}
            </div>
          )
        })}
      </div>
      <div className="kc-run-params-foot">
        <Button type="submit" variant="primary" size="sm" disabled={!editable || !dirty || busy}>
          {busy ? t`正在保存…` : t`保存参数`}
        </Button>
        {notice && (
          <span className={`kc-run-note-inline${notice.ok ? '' : ' is-warn'}`} role={notice.ok ? 'status' : 'alert'}>
            {notice.text}
          </span>
        )}
      </div>
      <ConsoleDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={t`改实盘参数`}
        description={t`确认修改实盘实例的参数`}
        led="warn"
        width={420}
        footer={
          <>
            <Button onClick={() => setConfirming(null)}>{t`取消`}</Button>
            <Button
              variant="danger"
              onClick={() => {
                const changes = confirming
                setConfirming(null)
                if (changes) void send(changes)
              }}
            >
              {t`确认修改`}
            </Button>
          </>
        }
      >
        <div className="kc-run-confirm">
          <p>
            <Trans>
              {instance.id} 在实盘账户 {instance.account} 上跑，改的参数下一根起就会用真钱执行：
            </Trans>
          </p>
          <ul>
            {Object.entries(confirming ?? {}).map(([key, value]) => (
              <li key={key}>{change(key, value)}</li>
            ))}
          </ul>
        </div>
      </ConsoleDialog>
    </form>
  )
}
