// SPDX-License-Identifier: AGPL-3.0-only
import { Trans } from '@lingui/react/macro'

// 试穿中 Agent 新加或改过的格子头上的标记（决策记录 0037）：跟顶上的「接受 / 还原」提示条配套，看得出这次改了哪几格。

export function TrialMark() {
  return (
    <span className="kc-trial-mark">
      <Trans>试穿</Trans>
    </span>
  )
}
