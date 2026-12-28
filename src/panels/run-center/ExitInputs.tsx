// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { EngineExitField } from '@katanaview/market/wire/engine'
import { Button } from '../../ui/Button'
import { TextInput } from '../../ui/TextInput'
import { exitFieldName, type ExitDraft, type ExitErrors, type StepRow } from './exit-limits-model'
import { VolumePickInput } from './VolumePickInput'
import type { EngineStore } from '../../connections/service/engine'

/** 出场设置的输入框（启动表单和改限额的表单共用）。unsupported 里的项引擎不认识，不给填、直说。 */
export function ExitInputs({
  draft,
  errors,
  unsupported,
  hidden = [],
  volume,
  onChange,
}: {
  draft: ExitDraft
  errors: ExitErrors
  unsupported: readonly EngineExitField[]
  /** 不画的项（原因由外面写）。 */
  hidden?: readonly EngineExitField[] | undefined
  /** 按成交额挑品种要读引擎的成交额、知道实例自己的品种；不给就不画。 */
  volume?: { store: EngineStore; instruments: readonly string[] } | undefined
  onChange: <K extends EngineExitField>(field: K, value: ExitDraft[K]) => void
}) {
  const { t } = useLingui()
  const has = (field: EngineExitField) => !unsupported.includes(field) && !hidden.includes(field)
  // 不画的项不再报「引擎不支持」
  const lacking = unsupported.filter((field) => !hidden.includes(field))
  const names = lacking.map(exitFieldName).join(t`、`)
  const error = (field: EngineExitField) =>
    errors[field] && (
      <p className="kc-run-field-error" role="alert">
        {errors[field]}
      </p>
    )
  const counts = (['maxConsecutiveLosses', 'lossPauseMinutes', 'maxHoldMinutes'] as const).filter(has)
  const rows: StepRow[] = draft.takeProfitSteps.length > 0 ? draft.takeProfitSteps : [{ gain: '', fraction: '' }]
  const setRow = (index: number, patch: Partial<StepRow>) =>
    onChange(
      'takeProfitSteps',
      rows.map((row, at) => (at === index ? { ...row, ...patch } : row)),
    )
  return (
    <>
      {counts.map((field) => (
        <div key={field} className="kc-run-field">
          <label>
            <span>{exitFieldName(field)}</span>
            <TextInput
              aria-label={exitFieldName(field)}
              aria-invalid={errors[field] ? true : undefined}
              inputMode="numeric"
              value={draft[field]}
              autoComplete="off"
              onChange={(event) => onChange(field, event.target.value)}
            />
          </label>
          {error(field)}
        </div>
      ))}
      {has('takeProfitSteps') && (
        <div className="kc-run-field">
          <span>{exitFieldName('takeProfitSteps')}</span>
          {rows.map((row, index) => {
            const step = index + 1
            return (
              <div key={index} className="kc-run-step">
                <TextInput
                  aria-label={t`第 ${step} 档盈利 %`}
                  placeholder={t`盈利 %`}
                  aria-invalid={errors.takeProfitSteps ? true : undefined}
                  inputMode="decimal"
                  value={row.gain}
                  autoComplete="off"
                  onChange={(event) => setRow(index, { gain: event.target.value })}
                />
                <TextInput
                  aria-label={t`第 ${step} 档卖出当时持仓 %`}
                  placeholder={t`卖出 %`}
                  aria-invalid={errors.takeProfitSteps ? true : undefined}
                  inputMode="decimal"
                  value={row.fraction}
                  autoComplete="off"
                  onChange={(event) => setRow(index, { fraction: event.target.value })}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t`删掉第 ${step} 档`}
                  disabled={draft.takeProfitSteps.length === 0}
                  onClick={() =>
                    onChange(
                      'takeProfitSteps',
                      rows.filter((_, at) => at !== index),
                    )
                  }
                >
                  {t`删掉`}
                </Button>
              </div>
            )
          })}
          <Button size="sm" onClick={() => onChange('takeProfitSteps', [...rows, { gain: '', fraction: '' }])}>
            {t`加一档`}
          </Button>
          <p className="kc-run-field-help">{t`盈利到这个百分数，卖掉当时持仓的这个比例`}</p>
          {error('takeProfitSteps')}
        </div>
      )}
      {volume && has('volumeTop') && (
        <VolumePickInput
          store={volume.store}
          instruments={volume.instruments}
          value={draft.volumeTop}
          error={errors.volumeTop}
          onChange={(next) => onChange('volumeTop', next)}
        />
      )}
      {lacking.length > 0 && (
        <p className="kc-run-note-inline is-warn">{t`引擎版本旧，不支持这几项：${names}。要用先升级引擎。`}</p>
      )}
    </>
  )
}
