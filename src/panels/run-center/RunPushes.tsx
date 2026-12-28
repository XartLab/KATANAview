// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { tasksClient, type PushChannel, type PushRecord, type Run } from '../../connections/sources/tasks'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { ChannelMark } from '../../ui/ChannelMark'
import { Led, type LedState } from '../../ui/Led'
import { PushChannelPicker } from './PushChannelPicker'
import { channelPreset, presetName, pushStatusName, pushViaName, truncationText } from './task-runs-model'

// 一次运行的报告推送（#2774）：推到了哪些渠道、成没成、为什么没成、什么时候；人可以对这份报告点「推送」再推一次。
// 推送失败不影响报告：报告已经在收件箱里。

const LED: Record<PushRecord['status'], LedState> = {
  sent: 'ok',
  failed: 'danger',
  silenced: 'warn',
  missing: 'warn',
  disabled: 'warn',
}

export function RunPushes({
  run,
  channels,
  pushAvailable,
  onPushed,
}: {
  run: Run
  channels: readonly PushChannel[]
  pushAvailable: boolean
  onPushed: (run: Run) => void
}) {
  // 显示时区变了要重画（决策记录 0023）。
  useDisplayZone()
  const { t } = useLingui()
  const [picking, setPicking] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  const push = async () => {
    setBusy(true)
    setFailed(null)
    const result = await tasksClient.push(run.id, selected)
    setBusy(false)
    if (!result.ok) {
      setFailed(result.status === 0 ? t`没有连上本机服务` : t`服务没推（${result.field ?? result.status}）`)
      return
    }
    setPicking(false)
    onPushed(result.value)
  }

  const names = new Map(channels.map((channel) => [channel.id, channel]))
  return (
    <section className="kc-task-pushes" aria-label={t`报告推送`}>
      <header className="kc-task-pushes-head">
        <strong>{t`报告推送`}</strong>
        {run.hasReport && pushAvailable && !picking && (
          <Button size="sm" onClick={() => setPicking(true)} aria-label={t`推送这份报告`}>
            {t`推送`}
          </Button>
        )}
      </header>
      {!run.hasReport && (
        <p className="kc-task-hint" role="status">
          {t`这次运行没有写出报告，没有可推的`}
        </p>
      )}
      {run.hasReport && !pushAvailable && (
        <p className="kc-task-hint" role="status">
          {t`这个服务没有推送渠道，推不了`}
        </p>
      )}
      {picking && (
        <div className="kc-task-push-pick">
          <PushChannelPicker channels={channels} selected={selected} onChange={setSelected} label={t`推到哪些渠道`} />
          <span className="kc-task-row">
            <Button size="sm" variant="primary" disabled={busy || selected.length === 0} onClick={() => void push()}>
              {busy ? t`正在推送` : t`推送到选的 ${selected.length} 个渠道`}
            </Button>
            <Button size="sm" onClick={() => setPicking(false)}>
              {t`取消`}
            </Button>
          </span>
          <span className="kc-task-hint">{t`人点的推送不看静默期。`}</span>
        </div>
      )}
      {failed && (
        <p className="kc-task-error" role="alert">
          {failed}
        </p>
      )}
      {run.hasReport && run.pushes.length === 0 && !picking && (
        <p className="kc-task-hint" role="status">
          {t`这份报告还没推过`}
        </p>
      )}
      {run.pushes.length > 0 && (
        <ul className="kc-task-list" aria-label={t`推送结果`}>
          {[...run.pushes].reverse().map((item, index) => {
            const preset = names.get(item.destination)?.preset
            return (
              <li key={`${item.at}|${item.destination}|${index}`} className="kc-task-item" data-status={item.status}>
                <span className="kc-task-name">
                  <Led state={LED[item.status]} label={pushStatusName(item.status)} />
                  {preset && <ChannelMark preset={channelPreset(preset)} size={20} />}
                  {item.name}
                  {preset && <span className="kc-task-channel-meta">{presetName(preset)}</span>}
                </span>
                <span className="kc-task-meta">
                  <span className="kc-task-status">{pushStatusName(item.status)}</span> · {pushViaName(item.via)} ·{' '}
                  {formatDateTime(item.at)}
                </span>
                {item.reason && (
                  <span className="kc-task-reason" role="note">
                    {item.reason}
                  </span>
                )}
                {item.truncated && (
                  <span className="kc-task-reason" role="note">
                    {truncationText(item.truncated)}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
