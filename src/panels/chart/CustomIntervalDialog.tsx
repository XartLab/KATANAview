import { useSelector } from '@tanstack/react-store'
import { useId, useState } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { NumberInput } from '../../ui/NumberInput'
import { Select } from '../../ui/Select'
import { MAX_CUSTOM_INTERVALS, usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { BAR_SIZES, BAR_TYPES, REVERSAL_VALUE, labelOf } from './shared'
import {
  BAR_KINDS,
  MAX_SIZE,
  MIN_SIZE,
  barInterval,
  defaultValue,
  intervalKey,
  intervalLabel,
  isPair,
  maxValue,
  presetsOf,
  type BarKind,
} from './timeframes'

// 添加自定义周期：照 TradingView 的 Add custom interval 对话框（2026-10-10 读自 tradingview.com，#221 补记）——
// 一个类型下拉加一个数字，按钮「取消」「添加」；加进来的周期出现在周期面板对应的节里。
// 时间柱的自定义周期（例如 7 分钟）要从小周期合成，不在这里（#225）。Reversal 有两个数（Probe 和回撤 Value），P&F 也有两个（格子和反转格数），多一个数字框。
// 第一个数的名字随类型走：Line break 的线数、Kagi 的反转量、P&F 的格子。
// 加完不自动切过去：到周期面板里点它。

const KINDS = BAR_KINDS.map((kind) => [kind, labelOf(BAR_TYPES, kind)] as const)
/** 第一个数的名字 / 第二个数的名字（没有第二个数是 null）。 */
const FIELD_LABELS: Partial<Record<BarKind, readonly [string, string | null]>> = {
  reversal: ['Probe', '回撤 Value'],
  linebreak: ['线数', '时间柱（分钟）'],
  kagi: ['反转量', null],
  pnf: ['格子', '反转格数'],
}
const labelsOf = (kind: BarKind): readonly [string, string | null] => FIELD_LABELS[kind] ?? ['大小', null]

export function CustomIntervalDialog({ open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const host = usePanelHost()
  const customs = useSelector(host.store, (state) => state.prefs.customIntervals)
  const formId = useId()
  const [kind, setKind] = useState<BarKind>('tick')
  const [size, setSize] = useState(BAR_SIZES.tick)
  const [value, setValue] = useState(REVERSAL_VALUE)
  // 还没改过数字时不报「已经有」：刚打开、刚换类型时填的是该类型的默认大小，它多半就在预设里。
  const [touched, setTouched] = useState(false)
  // 每次打开从头填：跟上一次的开关比，在渲染时调整。
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setKind('tick')
      setSize(BAR_SIZES.tick)
      setValue(REVERSAL_VALUE)
      setTouched(false)
    }
  }

  const interval = barInterval(kind, size, isPair(kind) ? value : undefined)
  const [sizeLabel, valueLabel] = labelsOf(kind)
  const wholeOnly = kind !== 'volume' && kind !== 'delta'
  const problem = !interval
    ? `${labelOf(BAR_TYPES, kind)} 的大小要 ${MIN_SIZE}–${MAX_SIZE.toLocaleString('en-US')} 的${wholeOnly ? '整数' : '数'}`
    : presetsOf(kind).some((item) => intervalKey(item) === intervalKey(interval)) ||
        customs.includes(intervalKey(interval))
      ? `列表里已经有 ${intervalLabel(interval)}`
      : customs.length >= MAX_CUSTOM_INTERVALS
        ? `自定义的周期最多 ${MAX_CUSTOM_INTERVALS} 个，先删几个`
        : null

  const showProblem = problem !== null && touched
  const message =
    problem === null && interval
      ? `会加进「${labelOf(BAR_TYPES, kind)}」一节：${intervalLabel(interval)}`
      : showProblem
        ? problem
        : `填一个大小，加进「${labelOf(BAR_TYPES, kind)}」一节`

  const submit = () => {
    if (!interval || problem) return
    host.addCustomInterval(intervalKey(interval))
    onClose()
  }

  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title="添加自定义周期"
      description="选一种非时间柱，填大小，加进周期面板。"
      width={360}
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          <Button variant="primary" type="submit" form={formId} disabled={problem !== null}>
            添加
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
          <span className="kc-tf-form-label">类型</span>
          <Select
            label="类型"
            value={kind}
            options={KINDS}
            width={160}
            onValue={(next) => {
              const nextKind = next as BarKind
              setKind(nextKind)
              setSize(BAR_SIZES[nextKind])
              setValue(isPair(nextKind) ? defaultValue(nextKind) : REVERSAL_VALUE)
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
            invalid={!interval}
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
              max={isPair(kind) ? maxValue(kind) : MAX_SIZE}
              width={96}
              invalid={!interval}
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
