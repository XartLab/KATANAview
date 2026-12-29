// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { Button } from '../ui/Button'
import { Led } from '../ui/Led'
import type { ConsoleController } from '../workspace/store'
import { useExternalReason } from './connections/use-external-reason'

// 试穿的提示条（决策记录 0037）：Agent 在「先问」档下改了当前工作区的面板，改动已经画出来、还没存进工作区。
// 照 Tern 主题选择器的「先看见，再决定」：接受才存，还原回到试穿前（切走工作区、关掉窗口也一样）。没在试穿就不显示。
// 因为 Agent 读过外部内容才试穿的（#713），后面写出原因：「读过外部内容：新闻」。

export function TrialBar({ controller }: { controller: ConsoleController }) {
  const { t } = useLingui()
  const trial = useSelector(controller.store, (state) => state.trial)
  const reason = useExternalReason(trial?.external)
  // 上一次点「接受」没成的原因；试穿结束就清掉。
  const [failure, setFailure] = useState<string | null>(null)
  if (!trial && failure) setFailure(null)
  if (!trial) return null
  const { agentName, changes } = trial
  return (
    <div className="kc-trial-bar" role="region" aria-label={t`Agent 试穿`}>
      <Led state="warn" label={t`试穿中`} />
      <p role="status">
        <Trans>
          Agent {agentName} 改了 {changes} 处，还没存进工作区
        </Trans>
      </p>
      {reason && <p className="kc-external-reason">{reason}</p>}
      {failure && (
        <p role="alert" className="kc-alert-message is-bad">
          {failure}
        </p>
      )}
      <Button size="sm" onClick={() => controller.revertTrial()}>
        <Trans>还原</Trans>
      </Button>
      <Button
        size="sm"
        variant="primary"
        onClick={() => {
          const result = controller.acceptTrial()
          setFailure(result.ok ? null : result.message)
        }}
      >
        <Trans>接受</Trans>
      </Button>
    </div>
  )
}
