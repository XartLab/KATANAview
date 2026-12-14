// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { PushChannel } from '../../connections/tasks'
import { Checkbox } from '../../ui/Checkbox'
import { presetName } from './task-runs-model'

// 报告推到哪几个通知渠道（#2774）：任务表单的「完成后推送」与运行详情的「推送」共用。
// 渠道是监控里「通知渠道」配的那些，这里只勾选，不另配；新加的预设（企业微信、邮件，#2399）合进来自动出现在这里。

export function PushChannelPicker({
  channels,
  selected,
  onChange,
  label,
}: {
  channels: readonly PushChannel[]
  selected: readonly string[]
  onChange: (next: string[]) => void
  label: string
}) {
  const { t } = useLingui()
  if (channels.length === 0)
    return (
      <p className="kc-task-hint" role="status">
        {t`还没有通知渠道：先到「监控」页的「通知渠道」加一个（飞书、Discord、Telegram 或通用 JSON）。`}
      </p>
    )
  // 勾过、后来被删掉的渠道也列出来，能取消勾选，不悄悄留在设置里。
  const gone = selected.filter((id) => !channels.some((channel) => channel.id === id))
  return (
    <div className="kc-task-channels" role="group" aria-label={label}>
      {channels.map((channel) => (
        <Checkbox
          key={channel.id}
          checked={selected.includes(channel.id)}
          onChange={(checked) =>
            onChange(checked ? [...selected, channel.id] : selected.filter((id) => id !== channel.id))
          }
        >
          <span className="kc-task-channel">
            {channel.name}
            <span className="kc-task-channel-meta">
              {presetName(channel.preset)}
              {channel.enabled ? '' : ` · ${t`已停用，不会发`}`}
            </span>
          </span>
        </Checkbox>
      ))}
      {gone.map((id) => (
        <Checkbox key={id} checked onChange={() => onChange(selected.filter((item) => item !== id))}>
          <span className="kc-task-channel">
            {id}
            <span className="kc-task-channel-meta">{t`渠道已删除`}</span>
          </span>
        </Checkbox>
      ))}
    </div>
  )
}
