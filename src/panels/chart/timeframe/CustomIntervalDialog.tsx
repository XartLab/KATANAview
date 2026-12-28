// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { FRAME_UNIT_NAMES, type FrameUnit } from '@katanaview/market/frames'
import { useLingui } from '@lingui/react'
import { textOf, type Text } from '../../../i18n/text'
import { translateText } from '../../../i18n/translate-message'
import { useSelector } from '@tanstack/react-store'
import { useId, useState } from 'react'
import { Button } from '../../../ui/Button'
import { ConsoleDialog } from '../../../ui/ConsoleDialog'
import { NumberInput } from '../../../ui/NumberInput'
import { Select } from '../../../ui/Select'
import { MAX_CUSTOM_INTERVALS, usePanelHost } from '../../kit/host'
import type { PanelContext } from '../../kit/types'
import { BAR_SIZES, BAR_TYPES, REVERSAL_VALUE, labelOf } from '../shared'
import { BAR_KINDS, intervalKey, isPair, type BarKind } from '../../kit/chart-interval'
import {
  customUnits,
  MAX_SIZE,
  MIN_SIZE,
  barInterval,
  defaultValue,
  draftFrame,
  intervalLabel,
  maxValue,
  presetsOf,
} from './timeframes'

// 添加自定义周期：照 TradingView 的 Add custom interval 对话框（2026-10-10 读自 tradingview.com，#221 补记；
// 2026-10-15 读帮助页，官方例子 205 分钟、82 天、37 周）——一个类型下拉加一个数字，按钮「取消」「添加」；加进来的周期出现在周期面板对应的节里。
// 类型下拉先列时间柱的单位（秒、分钟、小时、日、周、月），再是各种非时间柱。时间柱按 frames.ts 的文法规范化与查上限（draftFrame）：
// 60 分钟加的是 1 小时，超出上限、已经有的不保存并写明原因。数据源给不给这个周期不在这里管（#225 的 withResample）。
// 非时间柱：Reversal 有两个数（Probe 和回撤 Value），P&F 也有两个（格子和反转格数），多一个数字框。
// 第一个数的名字随类型走：Line break 的线数、Kagi 的反转量、P&F 的格子。
// 加完不自动切过去：到周期面板里点它。

type Kind = FrameUnit | BarKind
const kinds = (): readonly (readonly [Kind, string])[] => [
  ...customUnits(),
  ...BAR_KINDS.map((kind) => [kind, labelOf(BAR_TYPES, kind)] as const),
]
const isUnit = (kind: Kind): kind is FrameUnit => kind in FRAME_UNIT_NAMES
/** 刚打开、刚换类型时填的数：时间柱是 1，非时间柱是该类型的默认大小。 */
const startSize = (kind: Kind) => (isUnit(kind) ? 1 : BAR_SIZES[kind])
/** 第一个数的名字 / 第二个数的名字（没有第二个数是 null）。 */
const FIELD_LABELS: Partial<Record<BarKind, readonly [Text, Text | null]>> = {
  reversal: ['Probe', msg`回撤 Value`],
  linebreak: [msg`线数`, msg`时间柱（分钟）`],
  kagi: [msg`反转量`, null],
  pnf: [msg`格子`, msg`反转格数`],
}
const labelsOf = (kind: Kind): readonly [string, string | null] => {
  if (isUnit(kind)) return [t`数字`, null]
  const [first, second] = FIELD_LABELS[kind] ?? [msg`大小`, null]
  return [textOf(first), second === null ? null : textOf(second)]
}
const kindName = (kind: Kind) => (isUnit(kind) ? translateText(FRAME_UNIT_NAMES[kind]) : labelOf(BAR_TYPES, kind))

export function CustomIntervalDialog({ open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const host = usePanelHost()
  const customs = useSelector(host.store, (state) => state.prefs.customIntervals)
  const formId = useId()
  // 订阅语言：类型下拉与提示里的单位名每次渲染现翻。
  useLingui()
  const [kind, setKind] = useState<Kind>('M')
  const [size, setSize] = useState(startSize('M'))
  const [value, setValue] = useState(REVERSAL_VALUE)
  // 还没改过数字时不报「已经有」：刚打开、刚换类型时填的是该类型的默认大小，它多半就在预设里。
  const [touched, setTouched] = useState(false)
  // 每次打开从头填：跟上一次的开关比，在渲染时调整。
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setKind('M')
      setSize(startSize('M'))
      setValue(REVERSAL_VALUE)
      setTouched(false)
    }
  }

  const unit = isUnit(kind) ? kind : null
  const bar = unit ? null : barInterval(kind as BarKind, size, isPair(kind as BarKind) ? value : undefined)
  const draft = unit ? draftFrame(unit, size, customs) : null
  const [sizeLabel, valueLabel] = labelsOf(kind)
  const wholeOnly = kind !== 'volume' && kind !== 'delta'
  const valid = unit ? draft!.ok : bar !== null
  // 要存的周期的存法，和写给人看的名字。
  const key = draft?.ok ? draft.id : bar ? intervalKey(bar) : null
  const label = draft?.ok ? draft.label : bar ? intervalLabel(bar) : null
  const problem = draft
    ? draft.ok
      ? customs.length >= MAX_CUSTOM_INTERVALS
        ? t`自定义的周期最多 ${MAX_CUSTOM_INTERVALS} 个，先删几个`
        : null
      : draft.problem
    : !bar
      ? wholeOnly
        ? t`${kindName(kind)} 的大小要 ${MIN_SIZE}–${MAX_SIZE.toLocaleString('en-US')} 的整数`
        : t`${kindName(kind)} 的大小要 ${MIN_SIZE}–${MAX_SIZE.toLocaleString('en-US')} 的数`
      : presetsOf(kind as BarKind).some((item) => intervalKey(item) === intervalKey(bar)) ||
          customs.includes(intervalKey(bar))
        ? t`列表里已经有 ${intervalLabel(bar)}`
        : customs.length >= MAX_CUSTOM_INTERVALS
          ? t`自定义的周期最多 ${MAX_CUSTOM_INTERVALS} 个，先删几个`
          : null

  const showProblem = problem !== null && touched
  const sectionName = draft?.ok ? draft.section : kindName(kind)
  const message =
    problem === null && label
      ? draft?.ok && draft.folded
        ? t`会加进「${sectionName}」一节：${label}（${size} ${kindName(kind)}就是 ${label}）`
        : t`会加进「${sectionName}」一节：${label}`
      : showProblem
        ? problem
        : unit
          ? t`填一个数字，加进「对应」一节`
          : t`填一个大小，加进「${kindName(kind)}」一节`

  const submit = () => {
    if (!key || problem) return
    host.addCustomInterval(key)
    onClose()
  }

  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`添加自定义周期`}
      description={t({ message: '选一个单位或一种非时间柱，填数字，加进周期面板。', context: 'tooltip' })}
      width={360}
      footer={
        <>
          <Button onClick={onClose}>
            <Trans>取消</Trans>
          </Button>
          <Button variant="primary" type="submit" form={formId} disabled={problem !== null}>
            <Trans>添加</Trans>
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="k-dlg-body kc-tf-form"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <div className="kc-tf-form-row">
          <span className="kc-tf-form-label">
            <Trans>类型</Trans>
          </span>
          <Select
            label={t`类型`}
            value={kind}
            options={kinds()}
            width={160}
            onValue={(next) => {
              const nextKind = next as Kind
              setKind(nextKind)
              setSize(startSize(nextKind))
              setValue(!isUnit(nextKind) && isPair(nextKind) ? defaultValue(nextKind) : REVERSAL_VALUE)
              setTouched(false)
            }}
          />
        </div>
        <div className="kc-tf-form-row">
          <span className="kc-tf-form-label">{sizeLabel}</span>
          <NumberInput
            label={sizeLabel}
            value={size}
            min={MIN_SIZE}
            max={MAX_SIZE}
            width={96}
            invalid={!valid}
            onValue={(next) => {
              setSize(next)
              setTouched(true)
            }}
          />
        </div>
        {valueLabel && (
          <div className="kc-tf-form-row">
            <span className="kc-tf-form-label">{valueLabel}</span>
            <NumberInput
              label={valueLabel}
              value={value}
              min={MIN_SIZE}
              max={!isUnit(kind) && isPair(kind) ? maxValue(kind) : MAX_SIZE}
              width={96}
              invalid={!valid}
              onValue={(next) => {
                setValue(next)
                setTouched(true)
              }}
            />
          </div>
        )}
        <p className={`kc-tf-form-message${showProblem ? ' is-bad' : ''}`} role="status">
          {message}
        </p>
      </form>
    </ConsoleDialog>
  )
}
