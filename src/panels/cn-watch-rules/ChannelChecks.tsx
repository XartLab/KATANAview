// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { PushChannel } from '../../connections/sources/tasks'
import { ChannelMark, type ChannelPreset } from '../../ui/ChannelMark'
import { Checkbox } from '../../ui/Checkbox'

// 规则推到哪几个通知渠道（#3038）：照运行中心任务表单的「完成后推送」（run-center/PushChannelPicker.tsx，#2774）的样子，
// 面板之间不互相引入，所以这里另写一份最小的：渠道品牌图标、名字、停用的标出来；勾过又被删掉的渠道照样列出，能取消。
// 两份一样的件该搬到 KatanaUI（列在 #3038 的 PR「应搬到 KatanaUI 的件」里）。

const PRESETS: readonly ChannelPreset[] = ['feishu', 'wecom', 'dingtalk', 'slack', 'discord', 'telegram', 'json']
const presetOf = (preset: string): ChannelPreset | null => PRESETS.find((item) => item === preset) ?? null

export function ChannelChecks({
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
      <p className="kc-cnw-note" role="status">
        {t`还没有推送渠道：先到「设置 › 推送渠道」添加一个。`}
      </p>
    )
  const gone = selected.filter((id) => !channels.some((channel) => channel.id === id))
  return (
    <div className="kc-cnw-channels" role="group" aria-label={label}>
      {channels.map((channel) => (
        <Checkbox
          key={channel.id}
          checked={selected.includes(channel.id)}
          onChange={(checked) =>
            onChange(checked ? [...selected, channel.id] : selected.filter((id) => id !== channel.id))
          }
        >
          <span className="kc-cnw-channel">
            <ChannelMark preset={presetOf(channel.preset)} size={18} />
            {channel.name}
            {!channel.enabled && <span className="kc-cnw-sub">{t`已停用，不会发`}</span>}
          </span>
        </Checkbox>
      ))}
      {gone.map((id) => (
        <Checkbox key={id} checked onChange={() => onChange(selected.filter((item) => item !== id))}>
          <span className="kc-cnw-channel">
            {id}
            <span className="kc-cnw-sub">{t`渠道已删除`}</span>
          </span>
        </Checkbox>
      ))}
    </div>
  )
}
