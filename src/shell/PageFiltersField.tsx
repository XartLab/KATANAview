// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { DatasetField } from '@katanaview/market/wire/dataset'
import { filterName, pageFieldName, unitName } from '../analysis/user-page-columns'
import { filterOpsFor, MAX_PAGE_ITEMS, opNeedsValue } from '../analysis/user-page'
import type { FilterOp, PageFilter } from '../analysis/user-page-rows'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { Select } from '../ui/Select'
import { TextInput } from '../ui/TextInput'

// 筛选条件（#2783）：一行一条「字段 · 比较 · 值」，都满足才留。比较方式按字段类型给（数值比大小、文字等于与包含），
// 值的输入跟着字段类型（数值收数，单位照字段声明的写在旁边：% 的字段填 5 是 5%）。「缺值」专找停牌这类没有数的行。
export function PageFiltersField({
  fields,
  value,
  onValue,
  errorsAt,
}: {
  fields: readonly DatasetField[]
  value: readonly PageFilter[]
  onValue: (next: PageFilter[]) => void
  /** 第 index 条的校验问题。 */
  errorsAt: (index: number) => readonly string[]
}) {
  const { t, i18n } = useLingui()
  const byName = new Map(fields.map((field) => [field.name, field]))
  const fieldOptions = fields.map((field) => [field.name, pageFieldName(i18n, field, field.name)] as const)
  const replace = (index: number, next: PageFilter) => onValue(value.map((item, at) => (at === index ? next : item)))
  const fresh = (field: DatasetField, op?: FilterOp): PageFilter => {
    const ops = filterOpsFor(field)
    const chosen = op && ops.includes(op) ? op : ops[0]!
    return opNeedsValue(chosen)
      ? { field: field.name, op: chosen, value: field.type === 'boolean' ? true : '' }
      : { field: field.name, op: chosen }
  }
  return (
    <fieldset className="kc-upage-field">
      <legend>{t`筛选`}</legend>
      {value.length === 0 && <p className="kc-upage-hint">{t`不筛：数据集的每一行都算。`}</p>}
      {value.map((filter, index) => {
        const field = byName.get(filter.field)
        const ops = field ? filterOpsFor(field) : []
        const errors = errorsAt(index)
        const position = index + 1
        return (
          // 筛选条件没有自己的编号，同一字段可以有两条（区间），只能按位置认。
          <div className="kc-upage-filter" key={index}>
            <Select
              label={t`第 ${position} 条筛选的字段`}
              value={filter.field}
              options={fieldOptions}
              onValue={(name) => {
                const next = byName.get(name)
                if (next) replace(index, fresh(next, filter.op))
              }}
            />
            <Select
              label={t`第 ${position} 条筛选的比较`}
              value={filter.op}
              options={ops.map((op) => [op, filterName(i18n, op)] as const)}
              onValue={(op) => {
                if (field)
                  replace(index, {
                    ...fresh(field, op as FilterOp),
                    ...(opNeedsValue(op as FilterOp) && filter.value !== undefined ? { value: filter.value } : {}),
                  })
              }}
            />
            {opNeedsValue(filter.op) && field?.type === 'boolean' && (
              <Select
                label={t`第 ${position} 条筛选的值`}
                value={String(filter.value === true)}
                options={[
                  ['true', t`是`],
                  ['false', t`否`],
                ]}
                onValue={(next) => replace(index, { ...filter, value: next === 'true' })}
              />
            )}
            {opNeedsValue(filter.op) && field?.type !== 'boolean' && (
              <span className="kc-upage-filter-value">
                <TextInput
                  size="sm"
                  aria-label={t`第 ${position} 条筛选的值`}
                  aria-invalid={errors.length > 0 || undefined}
                  inputMode={field?.type === 'number' ? 'decimal' : undefined}
                  value={filter.value === undefined ? '' : String(filter.value)}
                  onChange={(event) => {
                    const text = event.target.value
                    // 数值字段：能读成数就存数（校验认数），读不成的先存原文，校验会指出来。
                    const number = Number(text)
                    replace(index, {
                      ...filter,
                      value: field?.type === 'number' && text.trim() !== '' && Number.isFinite(number) ? number : text,
                    })
                  }}
                />
                {field?.unit && <span className="kc-upage-unit">{unitName(i18n, field.unit)}</span>}
              </span>
            )}
            <IconButton
              label={t`删掉第 ${position} 条筛选`}
              onClick={() => onValue(value.filter((_, at) => at !== index))}
            >
              ×
            </IconButton>
            {errors.map((text) => (
              <p key={text} className="kc-upage-error" role="alert">
                {text}
              </p>
            ))}
          </div>
        )
      })}
      <Button
        size="sm"
        disabled={fields.length === 0 || value.length >= MAX_PAGE_ITEMS}
        onClick={() => {
          const first = fields[0]
          if (first) onValue([...value, fresh(first)])
        }}
      >
        {t`加一条筛选`}
      </Button>
    </fieldset>
  )
}
