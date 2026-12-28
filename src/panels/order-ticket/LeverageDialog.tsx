// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { MarginSettingView } from '@katanaview/market/wire/trading'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { NumberInput } from '../../ui/NumberInput'
import { Segmented } from '../../ui/Segmented'
import { Slider } from '../../ui/Slider'
import { usePanelHost } from '../kit/host'
import { FormMessage } from '../ledger-tables/FormMessage'
import { applyMarginChange, type MarginTarget } from './margin-change'

// 调杠杆弹层（#1043，#387 第二刀）：保证金模式（全仓 / 逐仓）+ 滑块与数字输入联动调杠杆，范围 1 到品种的最大杠杆，整数步进。
// 滑块用普通填充色（主会话评审第二版第 3 条），弹层是对话框，底色不透明（第二版第 2 条）。
// 确定经 applyMarginChange 调网关；交易锁着时确定不可用并写原因；被网关拒绝时原因写在弹层里，面板显示的值不变（面板读的是服务里的值）。

export function LeverageDialog({
  account,
  instrument,
  setting,
  modeOnly = false,
  locked,
  onChanged,
  onClose,
}: {
  account: string
  instrument: string
  setting: MarginSettingView
  /** 交易所账户：只改保证金模式（随单发给交易所）；杠杆只写本机台账，不给改。 */
  modeOnly?: boolean
  /** 全局交易锁锁着（只许减仓）。 */
  locked: boolean
  /** 改动（哪怕只成功了一半）之后：让面板重读保证金设置与估算。 */
  onChanged: () => void
  onClose: () => void
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const [mode, setMode] = useState<MarginTarget['mode']>(setting.mode)
  const [leverage, setLeverage] = useState(setting.leverage)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const changed = mode !== setting.mode || leverage !== setting.leverage

  const apply = async () => {
    setBusy(true)
    setMessage(null)
    try {
      const result = await applyMarginChange(
        host.execution,
        account,
        instrument,
        { mode: setting.mode, leverage: setting.leverage },
        { mode, leverage },
      )
      onChanged()
      if (result.ok) onClose()
      else setMessage(result.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <ConsoleDialog
      open
      plain
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={modeOnly ? t`保证金模式` : t`保证金模式与杠杆`}
      description={
        modeOnly
          ? t`改这个品种的保证金模式；之后下的单带这个模式。`
          : t`改这个品种的保证金模式和杠杆倍数；确定后经执行网关生效。`
      }
      width={340}
      className="kc-ot-lev-dialog"
    >
      <div className="k-dlg-body kc-ot-lev">
        <div className="kc-ot-block">
          <span className="kc-ot-label">{t`保证金模式`}</span>
          <Segmented
            label={t`保证金模式`}
            value={mode}
            options={[
              ['cross', t`全仓`],
              ['isolated', t`逐仓`],
            ]}
            onValue={(next) => setMode(next === 'isolated' ? 'isolated' : 'cross')}
          />
        </div>
        {!modeOnly && (
          <div className="kc-ot-block">
            <span className="kc-ot-label">{t`杠杆（最大 ${setting.maxLeverage}x）`}</span>
            <div className="kc-ot-lev-row">
              <Slider
                plain
                label={t`杠杆滑块`}
                value={leverage}
                min={1}
                max={setting.maxLeverage}
                onValue={setLeverage}
              />
              <NumberInput
                label={t`杠杆倍数`}
                value={leverage}
                min={1}
                max={setting.maxLeverage}
                step={1}
                unit="x"
                width={72}
                onValue={(next) => setLeverage(Math.round(next))}
              />
            </div>
          </div>
        )}
        {locked && <p className="kc-ot-locked">{t`交易已锁定：先在顶栏解锁，再改保证金模式和杠杆。`}</p>}
        <FormMessage text={message} bad />
      </div>
      <footer className="k-dlg-foot">
        <Button onClick={onClose}>{t`取消`}</Button>
        <Button variant="primary" disabled={locked || busy || !changed} onClick={apply}>
          {t`确定`}
        </Button>
      </footer>
    </ConsoleDialog>
  )
}
