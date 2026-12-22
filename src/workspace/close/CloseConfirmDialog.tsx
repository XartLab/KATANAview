// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useRef, useState } from 'react'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Select } from '../../ui/Select'
import type { CloseMuteScope } from './close-confirm'
import type { CloseRequest } from './use-close-confirm'

// 关闭改过的面板前的确认框（#750）：照 ATAS 关模块时的询问（Don't Ask Again / Today），写法跟下单确认、平仓确认一样：
// 标题一句、正文一句，左下是「不再询问」与期限，右下取消与主按钮。关闭其他、关闭所有、关工作区只问这一次，正文写改过的有几个。
// 替换面板（#1323）一样丢掉改动，用同一个框：标题、正文、主按钮写「替换」。

export function CloseConfirmDialog({
  request,
  onCancel,
  onConfirm,
}: {
  request: CloseRequest | null
  onCancel: () => void
  /** mute：勾了「不再询问」时选的期限；没勾是 null。 */
  onConfirm: (mute: CloseMuteScope | null) => void
}) {
  const { t } = useLingui()
  const [quiet, setQuiet] = useState(false)
  const [scope, setScope] = useState<CloseMuteScope>('forever')
  // 每次问都从「没勾」开始：来了新的请求就复位（在渲染时调整，不用 effect）。关上时留着上一次的，收起的动画里字不跳。
  const [shown, setShown] = useState(request)
  if (request !== null && request !== shown) {
    setShown(request)
    setQuiet(false)
    setScope('forever')
  }
  // 点了「关闭」还是取消（Esc、点外面、取消钮）：关上以后焦点落的地方不同，见 CloseRequest.focusAfter。只在事件里写、关上时读。
  const confirmed = useRef(false)
  const focusAfter = shown?.focusAfter
  const count = shown?.count ?? 0
  const replacing = shown?.target === 'replace'
  return (
    <ConsoleDialog
      open={request !== null}
      plain
      onOpenChange={(next) => {
        if (next) return
        confirmed.current = false
        onCancel()
      }}
      title={shown?.target === 'workspace' ? t`关闭工作区` : replacing ? t`替换面板` : t`关闭面板`}
      description={
        replacing ? t`替换以后，面板的设置、指标与画图都没了。` : t`关掉以后，面板的设置、指标与画图都没了。`
      }
      width={420}
      finalFocus={focusAfter ? () => focusAfter(confirmed.current) ?? true : undefined}
    >
      <div className="k-dlg-body">
        <p>
          {replacing
            ? t`这个面板改过设置、加了指标或画了图，替换以后这些改动都没了。`
            : shown?.target === 'workspace'
              ? t`这个工作区里有 ${count} 个面板改过设置、加了指标或画了图，关掉以后这些改动都没了。`
              : count > 1
                ? t`要关的面板里有 ${count} 个改过设置、加了指标或画了图，关掉以后这些改动都没了。`
                : t`这个面板改过设置、加了指标或画了图，关掉以后这些改动都没了。`}
        </p>
      </div>
      <footer className="k-dlg-foot">
        <Checkbox checked={quiet} onChange={setQuiet}>
          {t`不再询问`}
        </Checkbox>
        {quiet && (
          <Select
            label={t`不再询问的期限`}
            value={scope}
            options={[
              ['forever', t`以后都不问`],
              ['today', t`今天不再问`],
            ]}
            onValue={(value) => setScope(value as CloseMuteScope)}
          />
        )}
        <span className="k-spacer" />
        <Button
          onClick={() => {
            confirmed.current = false
            onCancel()
          }}
        >
          {t`取消`}
        </Button>
        <Button
          variant="danger"
          onClick={() => {
            confirmed.current = true
            onConfirm(quiet ? scope : null)
          }}
        >
          {replacing ? t({ message: '替换', context: '确认按钮' }) : t`关闭`}
        </Button>
      </footer>
    </ConsoleDialog>
  )
}
