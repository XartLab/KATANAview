// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { NumberInput } from '../../ui/NumberInput'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { MAX_CONDITIONS, NUMBER_OPS, TEXT_OPS, type ScreenCondition, type ScreenOp } from '../kit/screens'
import type { PanelDialogProps } from '../kit/types'
import { categoryText, fieldLabel, opLabel, parseConditions, SCREENER_FIELDS, screenerField } from './screener-model'

// 加或改一个筛选条件（照 TradingView 筛选条的手动阈值：字段、比较、数）。params 是 { index }：改第几个；没有就是加一个。
// 存进面板设置的 conditions（JSON），走 ctx.dispatch。

const indexOf = (params: unknown): number | null => {
  const index = (params as { index?: unknown } | undefined)?.index
  return typeof index === 'number' && Number.isInteger(index) && index >= 0 ? index : null
}

const FRESH: ScreenCondition = { field: 'changePercent', op: 'gt', value: 5 }

export function ConditionDialog({ ctx, open, onClose, params }: PanelDialogProps) {
  if (!open) return null
  const index = indexOf(params)
  const conditions = parseConditions(ctx.settings.conditions)
  const editing = index !== null && index < conditions.length ? index : null
  return (
    <ConditionForm
      key={editing ?? 'new'}
      initial={editing === null ? FRESH : conditions[editing]}
      editing={editing !== null}
      full={editing === null && conditions.length >= MAX_CONDITIONS}
      onClose={onClose}
      onSave={(condition) => {
        const next =
          editing === null
            ? [...conditions, condition]
            : conditions.map((item, at) => (at === editing ? condition : item))
        ctx.dispatch({ type: 'set', key: 'conditions', value: JSON.stringify(next) })
        onClose()
      }}
      onRemove={() => {
        ctx.dispatch({
          type: 'set',
          key: 'conditions',
          value: JSON.stringify(conditions.filter((_, at) => at !== editing)),
        })
        onClose()
      }}
    />
  )
}

function ConditionForm({
  initial,
  editing,
  full,
  onClose,
  onSave,
  onRemove,
}: {
  initial: ScreenCondition
  editing: boolean
  full: boolean
  onClose: () => void
  onSave: (condition: ScreenCondition) => void
  onRemove: () => void
}) {
  const { t } = useLingui()
  const [condition, setCondition] = useState(initial)
  const spec = screenerField(condition.field)
  const numeric = spec?.kind === 'number'
  const ops = numeric ? NUMBER_OPS : TEXT_OPS
  const pickField = (field: string) => {
    const kind = screenerField(field)?.kind
    setCondition((current) =>
      kind === screenerField(current.field)?.kind
        ? { ...current, field, value: field === 'product' ? 'perp' : current.value }
        : kind === 'number'
          ? { field, op: 'gt', value: 0 }
          : { field, op: 'eq', value: field === 'product' ? 'perp' : '' },
    )
  }
  const valid = numeric
    ? typeof condition.value === 'number' && Number.isFinite(condition.value)
    : typeof condition.value === 'string' && condition.value.trim() !== ''
  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={editing ? t`改筛选条件` : t`加筛选条件`}
      description={
        full
          ? t`条件满了（最多 ${MAX_CONDITIONS} 个），先删几个`
          : t`所有条件都满足的品种才留下；百分比按百分数填（5 表示 5%）。`
      }
      width={520}
      footer={
        <>
          {editing && <Button onClick={onRemove}>{t`删掉这个条件`}</Button>}
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button variant="primary" disabled={!valid || full} onClick={() => onSave(condition)}>
            {editing ? t`改` : t`加`}
          </Button>
        </>
      }
    >
      <div className="k-dlg-body kc-scr-cond">
        <Select
          label={t`字段`}
          value={condition.field}
          options={SCREENER_FIELDS.map((field) => [field.id, fieldLabel(field.id)] as const)}
          onValue={pickField}
          width={160}
        />
        <Select
          label={t`比较`}
          value={condition.op}
          options={ops.map((op) => [op, opLabel(op)] as const)}
          onValue={(op) => setCondition((current) => ({ ...current, op: op as ScreenOp }))}
          width={64}
        />
        {numeric ? (
          <NumberInput
            label={t`阈值`}
            value={typeof condition.value === 'number' ? condition.value : 0}
            onValue={(value) => setCondition((current) => ({ ...current, value }))}
            step={spec.format === 'percent' ? 0.5 : 1}
            unit={spec.format === 'percent' ? '%' : undefined}
            width={120}
          />
        ) : condition.field === 'product' ? (
          <Select
            label={t`阈值`}
            value={String(condition.value)}
            options={(['spot', 'perp'] as const).map((value) => [value, categoryText('product', value)] as const)}
            onValue={(value) => setCondition((current) => ({ ...current, value }))}
          />
        ) : (
          <TextInput
            aria-label={t`阈值`}
            maxLength={64}
            value={String(condition.value)}
            onChange={(event) => setCondition((current) => ({ ...current, value: event.target.value }))}
          />
        )}
      </div>
    </ConsoleDialog>
  )
}
