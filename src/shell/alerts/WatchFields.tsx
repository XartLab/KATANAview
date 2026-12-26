// SPDX-License-Identifier: AGPL-3.0-only
import { conditionKind, type AlertCondition, type WatchTiming } from '@katanaview/alerts'
import { frameTag } from '@katanaview/market/frames'
import { useLingui } from '@lingui/react/macro'
import { TIMINGS, watchConditions, watchNumber } from '../../panels/kit/alerts/alerts'
import type { WatchOffer } from '../../panels/kit/alerts/watch-offer'
import { textOptions } from '../../i18n/text'
import { NumberInput } from '../../ui/NumberInput'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { priceStep } from './alert-form'
import {
  chooseLeft,
  chooseRight,
  chooseWatchCondition,
  rightLines,
  waitsFor,
  watchKinds,
  type WatchForm,
} from './watch-form'

/** 建提醒窗里看图上指标、画线、策略信号的那几行：看哪条、条件、跟谁比、什么时候判断（#1991）。 */
export function WatchFields({
  offer,
  form,
  onForm,
}: {
  offer: WatchOffer
  form: WatchForm
  onForm: (form: WatchForm) => void
}) {
  const { t } = useLingui()
  const left = offer.lines[form.left]!
  const kind = conditionKind(form.condition)
  const step = priceStep(null, Math.abs(form.value))
  const other = typeof form.right === 'number' ? offer.lines[form.right]! : null
  const waits = waitsFor(offer, form)
  const now = (last: number | null) => (last === null ? '' : t`现在 ${watchNumber(last)}`)
  return (
    <>
      <div className="kc-alert-row">
        <span className="kc-alert-label">
          {t`看哪条`}
          <small>{now(left.last)}</small>
        </span>
        {offer.lines.length > 1 && !(offer.lines.length === 2 && form.right !== 'value') ? (
          <Select
            label={t`看哪条`}
            value={String(form.left)}
            options={offer.lines.map((line, index) => [String(index), line.label] as const)}
            width={240}
            onValue={(value) => onForm(chooseLeft(offer, form, Number(value)))}
          />
        ) : (
          <b className="kc-alert-fixed" title={left.label}>
            {left.label}
          </b>
        )}
      </div>
      <div className="kc-alert-row">
        <span className="kc-alert-label">{t`条件`}</span>
        <Select
          label={t`条件`}
          value={form.condition}
          options={textOptions(watchKinds(offer, form).flatMap((id) => watchConditions(id)))}
          width={240}
          onValue={(value) => onForm(chooseWatchCondition(form, value as AlertCondition))}
        />
      </div>
      {kind !== 'signal' && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {t`跟谁比`}
            <small>{other ? now(other.last) : ''}</small>
          </span>
          {form.right === 'line' ? (
            <b className="kc-alert-fixed">{offer.line!.label}</b>
          ) : (
            <Select
              label={t`跟谁比`}
              value={String(form.right)}
              options={[
                ['value', kind === 'channel' ? t`一段区间` : t`一个数`] as const,
                ...(kind === 'channel' ? [] : rightLines(offer, form.left)).map(
                  ({ line, index }) => [String(index), line.label] as const,
                ),
              ]}
              width={240}
              onValue={(value) => onForm(chooseRight(offer, form, value === 'value' ? value : Number(value)))}
            />
          )}
        </div>
      )}
      {kind !== 'signal' && form.right === 'value' && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {kind === 'channel' ? t`区间` : t`数值`}
            <small>{kind === 'channel' && form.upper <= form.value ? t({ message: '上沿要高过下沿' }) : ''}</small>
          </span>
          <span className="kc-alert-move">
            <NumberInput
              label={kind === 'channel' ? t`下沿` : t`数值`}
              value={form.value}
              step={step}
              width={112}
              onValue={(value) => onForm({ ...form, value })}
            />
            {kind === 'channel' && (
              <>
                <span className="k-help">–</span>
                <NumberInput
                  label={t`上沿`}
                  value={form.upper}
                  step={step}
                  width={112}
                  invalid={form.upper <= form.value}
                  onValue={(upper) => onForm({ ...form, upper })}
                />
              </>
            )}
          </span>
        </div>
      )}
      <div className="kc-alert-row">
        <span className="kc-alert-label">
          {t`判断`}
          <small>
            {waits > 0
              ? t({ message: `线往左平移了 ${waits} 根，要等后面 ${waits} 根也走完`, context: 'tooltip' })
              : form.timing === 'close'
                ? t({ message: `${frameTag(offer.interval)} 这根走完才算`, context: 'tooltip' })
                : t({
                    message: `${frameTag(offer.interval)} 没走完也算，可能又变回去；断线期间不补`,
                    context: 'tooltip',
                  })}
          </small>
        </span>
        <Segmented
          size="sm"
          label={t`判断`}
          value={form.timing}
          options={textOptions(TIMINGS)}
          disabled={waits > 0 ? { live: t`这条线往左平移过，走着的这根还没有值` } : undefined}
          onValue={(value) => onForm({ ...form, timing: value as WatchTiming })}
        />
      </div>
    </>
  )
}
