// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { Compare } from '../../analysis/brief/doc'
import { JUDGEABLE, nextTradingDay } from '../../analysis/brief/judge'
import { datasetName, fieldName } from '../../connections/dataset-names'
import { renderProblem, type Problem } from '../../i18n/problem'
import { Button } from '../../ui/Button'
import { DateTimeInput } from '../../ui/DateTimeInput'
import { NumberInput } from '../../ui/NumberInput'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'

// 手写一条明日验证（规格 #1802，用户 2026-11-12 定第 5 条：v1 就能从零手写验证条件）。
// 字段跟 Agent 交的结构化条件一样：数据集、行、列、比较、阈值、目标交易日。数据集只列能事后核、现在有连接提供的；
// 列只列数值列。写下即生效（人写的不用再接受），同样过「事后」判定、同样计战绩，来源记「手写」。
// 那句话由这里按所选拼出来（数据集名、行、列名、比较词），阈值的位置留 {n}，由看板按阈值填，跟 Agent 的条件同一种画法。

const OPS: readonly Compare[] = ['>=', '>', '<=', '<', '==', '!=']

export function CheckForm({ date, onDone }: { date: string; onDone: () => void }) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const datasets = [...JUDGEABLE].flatMap((id) => {
    const spec = host.briefs.specOf(id)
    return spec ? [{ id, spec }] : []
  })
  const [dataset, setDataset] = useState(datasets[0]?.id ?? '')
  const spec = datasets.find((item) => item.id === dataset)?.spec ?? null
  const columns = (spec?.fields ?? []).filter((field) => field.type === 'number' && field.role !== 'key')
  const [chosenColumn, setColumn] = useState<string | null>(null)
  const column = columns.find((field) => field.name === chosenColumn) ?? columns[0] ?? null
  const [key, setKey] = useState('')
  const [op, setOp] = useState<Compare>('>=')
  const [value, setValue] = useState(0)
  const [target, setTarget] = useState(() => nextTradingDay(date))
  const [problems, setProblems] = useState<readonly Problem[]>([])
  const words: Record<Compare, string> = {
    '>=': t`不低于`,
    '>': t`高于`,
    '<=': t`不高于`,
    '<': t`低于`,
    '==': t`等于`,
    '!=': t`不等于`,
  }
  const columnText = (field: { name: string; label: string; unit?: string }) => {
    const name = fieldName(i18n, field.name, field.label)
    const unit = field.unit
    return unit ? t`${name}（${unit}）` : name
  }

  if (datasets.length === 0)
    return <p className="kc-an-text is-note">{t`没有连接提供能事后核的 A 股数据集，写不了条件。`}</p>

  const write = () => {
    if (!column) return
    // 行是数据集里的键（一只票的代码、一个日期）；花括号是句子里数的位置，不让它混进来。
    const row = key.replace(/[{}]/g, '').trim()
    const table = datasetName(i18n, dataset, spec?.name)
    const label = fieldName(i18n, column.name, column.label)
    const word = words[op]
    const slot = '{n}'
    const text = row ? t`${table}里 ${row} 的${label}${word} ${slot}` : t`${table}的${label}${word} ${slot}`
    const result = host.briefs.act({
      type: 'writeCheck',
      writtenOn: date,
      target,
      dataset,
      key: row || null,
      column: column.name,
      op,
      value,
      text,
    })
    if (result.ok) onDone()
    else setProblems(result.problems)
  }

  return (
    <div className="kc-an-stack is-column gap-tight" role="group" aria-label={t`手写一条明日验证`}>
      <div className="kc-an-stack is-row gap-tight">
        <Select
          label={t`数据集`}
          value={dataset}
          options={datasets.map(({ id, spec: item }) => [id, datasetName(i18n, id, item.name)] as const)}
          onValue={(id) => {
            setDataset(id)
            setColumn(null)
          }}
        />
        <TextInput
          size="sm"
          aria-label={t`行`}
          placeholder={t`行（键）；那天只有一行时不填`}
          value={key}
          onChange={(event) => setKey(event.target.value)}
        />
        <Select
          label={t`列`}
          value={column?.name ?? null}
          options={columns.map((field) => [field.name, columnText(field)] as const)}
          onValue={setColumn}
        />
        <Select
          label={t`比较`}
          value={op}
          options={OPS.map((item) => [item, words[item]] as const)}
          onValue={(item) => setOp(item as Compare)}
        />
        <NumberInput
          size="sm"
          label={t`阈值`}
          value={value}
          step={column?.unit === '%' ? 0.1 : 1}
          unit={column?.unit === '%' ? '%' : undefined}
          onValue={setValue}
        />
        <DateTimeInput size="sm" label={t`目标交易日`} date={target} onDate={setTarget} />
      </div>
      <div className="kc-an-stack is-row gap-tight">
        <Button size="sm" variant="primary" disabled={!column} onClick={write}>
          {t`写下`}
        </Button>
        <Button size="sm" onClick={onDone}>
          {t`取消`}
        </Button>
        <span className="kc-an-text is-note">{t`写下即生效，跟 Agent 的条件一样在目标交易日收盘定稿后判；开盘后才写的不计战绩。`}</span>
      </div>
      {problems.length > 0 && (
        <p className="kc-an-cite-problem" role="alert">
          {problems
            .map((problem) => renderProblem(problem, i18n))
            .join(t({ message: '；', context: '原因之间的分隔符' }))}
        </p>
      )}
    </div>
  )
}
