// SPDX-License-Identifier: AGPL-3.0-only
import { EXTEND_MAX, extendStart, type ExtendUnit } from '@katanaview/market/dataset-ops'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import '../../styles/data-ops.css'
import type { DatasetOp, DatasetStatus, OpInput } from '../../connections/data-status'
import { formatDate } from '../../time/format'
import { Button } from '../../ui/Button'
import { InlineConfirm } from '../../ui/InlineConfirm'
import { NumberInput } from '../../ui/NumberInput'
import { OpStatus, type OpStatusTone } from '../../ui/OpStatus'
import { Segmented } from '../../ui/Segmented'
import { clearImpact } from './data-status-model'
import { isBusy, type OpState } from './use-dataset-ops'
import { useOpText } from './use-op-text'

// 点开一行的「操作」（#2860，TSP X14 数据页的立即同步、扩展历史、清除、重算）：一排按钮位置固定，下面一行就地写进度与结果，
// 清除在按钮下面展开二次确认、逐条写影响。没有派生数据的数据集不出「重算」。不做手工改值（决策记录 0046）。
// 同一行同时只有一个操作：跑着的那个按钮转圈（pending），别的灰着并写原因。

export type OpsAvailability = {
  /** 能向来源取（仓库可写、有来源）；不能时写原因。 */
  fetch: string | null
  /** 能改仓库（清除、重算）；不能时写原因。 */
  write: string | null
}

const toneOf = (state: OpState | undefined): OpStatusTone =>
  !state ? 'idle' : state.phase === 'failed' ? 'danger' : state.phase === 'done' ? 'ok' : 'busy'

export function DatasetOps({
  dataset,
  state,
  blocked,
  onRun,
}: {
  dataset: DatasetStatus
  state: OpState | undefined
  blocked: OpsAvailability
  onRun: (input: Omit<OpInput, 'schema' | 'instrument'>) => void
}) {
  const { t } = useLingui()
  const text = useOpText()
  const [value, setValue] = useState(1)
  const [unit, setUnit] = useState<ExtendUnit>('year')
  const [confirming, setConfirming] = useState(false)
  const busy = isBusy(state)
  const running = (op: DatasetOp) => busy && state?.op === op
  const why = (kind: 'fetch' | 'write', op: DatasetOp) =>
    running(op) ? undefined : busy ? t`正在做别的操作，等它做完` : (blocked[kind] ?? undefined)
  const target = dataset.coverage ? extendStart(dataset.coverage.from, value, unit) : null
  const units: readonly (readonly [ExtendUnit, string])[] = [
    ['month', t`月`],
    ['year', t`年`],
  ]
  const description = state ? text.describe(state, dataset) : undefined
  const impact = clearImpact(dataset)
  const rows = dataset.rows
  const instrument = dataset.instrument
  const period = text.periodName(dataset.schema)

  return (
    <section className="kc-dops" aria-label={t`操作`} data-dataset-ops={dataset.id}>
      <div className="kc-dops-bar">
        <Button
          size="sm"
          variant="primary"
          pending={running('sync')}
          disabled={why('fetch', 'sync') !== undefined}
          title={why('fetch', 'sync') ?? t`本机最后一根之后取到最近一个已定版的交易日`}
          onClick={() => onRun({ op: 'sync' })}
        >
          {t`立即同步`}
        </Button>
        {/* 先动作名、再参数、再结果预览，按钮放最后：「扩展历史 [1] [月|年] → 从 2024-10-01 起 [开始]」。
            预览的日期定长，按钮的位置不随参数与忙碌变。 */}
        <span className="kc-dops-group" role="group" aria-label={t`扩展历史`}>
          <span className="kc-dops-label" aria-hidden>
            {t`扩展历史`}
          </span>
          <NumberInput
            size="sm"
            width={52}
            value={value}
            min={1}
            max={EXTEND_MAX[unit]}
            step={1}
            label={unit === 'year' ? t`往前补几年` : t`往前补几个月`}
            onValue={(next) => setValue(Math.max(1, Math.min(EXTEND_MAX[unit], Math.round(next))))}
          />
          <Segmented
            size="sm"
            value={unit}
            options={units}
            label={t`单位`}
            onValue={(next) => {
              const picked = next as ExtendUnit
              setUnit(picked)
              setValue((prev) => Math.min(prev, EXTEND_MAX[picked]))
            }}
          />
          {target !== null && (
            <span className="kc-data-muted kc-dops-target">{t`→ 从 ${formatDate(target, 'utc')} 起`}</span>
          )}
          <Button
            size="sm"
            pending={running('extend')}
            disabled={why('fetch', 'extend') !== undefined}
            title={why('fetch', 'extend')}
            aria-label={t`开始扩展历史`}
            onClick={() => onRun({ op: 'extend', value, unit })}
          >
            {t`开始`}
          </Button>
        </span>
        {dataset.derived.length > 0 && (
          <Button
            size="sm"
            pending={running('recompute')}
            disabled={why('write', 'recompute') !== undefined}
            title={why('write', 'recompute') ?? t`按仓库里现在的数重算 ${dataset.derived.join('、')}`}
            onClick={() => onRun({ op: 'recompute' })}
          >
            {t`重算`}
          </Button>
        )}
        <Button
          size="sm"
          variant="danger"
          className="kc-dops-clear"
          pending={running('clear')}
          disabled={why('write', 'clear') !== undefined}
          title={why('write', 'clear')}
          aria-expanded={confirming}
          onClick={() => setConfirming(true)}
        >
          {t`清除…`}
        </Button>
      </div>
      <OpStatus tone={toneOf(state)} text={description} progress={state?.progress} label={t`${instrument} 操作进度`} />
      {(blocked.fetch ?? blocked.write) && !busy && (
        <p className="kc-data-muted kc-dops-why">{blocked.fetch ?? blocked.write}</p>
      )}
      {confirming && (
        <InlineConfirm
          title={t`清除 ${instrument} 的${period}（${dataset.schema}）的本地数据？`}
          items={[
            dataset.coverage
              ? t`删 ${rows} 行，${text.range(dataset.coverage.from, dataset.coverage.to)}（${dataset.coverage.segments} 段），连同取数记录`
              : t`删 ${rows} 行，连同取数记录`,
            ...impact.map((item) => t`会变空：${text.impactText(item)}`),
          ]}
          note={t`不能恢复，也不会自动补回；这一行会从表里消失，再要就在图表里重新看这段，按来源重新取。`}
          confirmLabel={t`确认清除`}
          cancelLabel={t`取消`}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false)
            onRun({ op: 'clear' })
          }}
        />
      )}
    </section>
  )
}
