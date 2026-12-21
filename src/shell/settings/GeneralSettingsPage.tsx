// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { Toggle } from '../../ui/Toggle'
import { shouldConfirmClose } from '../../workspace/close/close-confirm'
import type { SettingsPageProps } from './settings-types'

// 「设置 › 通用」（#750）：照 ATAS Common Settings › Closing Modules，关改过的面板前问不问。
// 确认框里选了「不再询问」或「今天不再问」以后，从这里重新打开。跟账户走，所有工作区共用。设置项的 id 在 settings-pages.ts 的登记表里。

export function GeneralSettingsPage({ controller, show }: SettingsPageProps) {
  const { t } = useLingui()
  const mute = useSelector(controller.store, (state) => state.prefs.closeMute)
  // 「今天不再问」按打开这一页的这一刻判（不在渲染里取时间）。
  const [openedAt] = useState(() => Date.now())
  const asking = shouldConfirmClose(mute, openedAt)
  if (!show('closeConfirm')) return null
  return (
    <div className="kc-settings-rows">
      <div className="kc-alert-row">
        <span className="kc-alert-label">
          {t`关闭面板前确认`}
          <small>
            {asking
              ? t`关闭改过设置、加了指标或画了图的面板前先问一声`
              : mute === 'forever'
                ? t`选过不再询问，现在直接关`
                : t`今天不再问，明天起照常问`}
          </small>
        </span>
        <Toggle
          checked={asking}
          label={t`关闭面板前确认`}
          onChange={(on) => controller.setCloseMute(on ? null : 'forever')}
        />
      </div>
    </div>
  )
}
