// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/LineEndSelect.tsx，取自 28b5ede（2026-10-22）。
// 改写：线端选择（设置窗「线」那一行的左端、右端）：方形按钮画当前线端，点开两行「普通 / 箭头」，右端的图形左右镜像。
// 弹层用 RadioMenu；T5（#1040 画图设置窗）用它。

import { useLingui } from '@lingui/react/macro'
import { iconButtonClass } from '../../../ui/IconButton'
import { LINE_END_PATHS } from './drawing-style-options'
import { RadioMenu } from './RadioMenu'

function EndIcon({ value, mirrored }: { value: 0 | 1; mirrored: boolean }) {
  return (
    <svg
      width="28"
      height="28"
      fill="none"
      style={{ transform: mirrored ? 'scaleX(-1)' : undefined }}
      aria-hidden="true"
    >
      <path stroke="currentColor" d={LINE_END_PATHS[value]} />
    </svg>
  )
}

export function LineEndSelect({
  side,
  value,
  onChange,
}: {
  side: 'left' | 'right'
  value: 0 | 1
  onChange: (value: 0 | 1) => void
}) {
  const { t } = useLingui()
  const mirrored = side === 'right'
  return (
    <RadioMenu
      value={value}
      onPick={onChange}
      label={side === 'left' ? t`左端` : t`右端`}
      className={iconButtonClass('kc-end-btn')}
      options={[
        { value: 0, label: t`普通`, preview: <EndIcon value={0} mirrored={mirrored} /> },
        { value: 1, label: t`箭头`, preview: <EndIcon value={1} mirrored={mirrored} /> },
      ]}
    >
      <EndIcon value={value} mirrored={mirrored} />
    </RadioMenu>
  )
}
