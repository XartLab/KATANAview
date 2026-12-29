// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { PushPreview } from '../../connections/sources/tasks'
import { ChannelMark } from '../../ui/ChannelMark'
import { channelPreset, presetName, previewShape, truncationText } from './task-runs-model'

// 「预览消息」（#2774）：按选中的渠道显示服务排好的消息，跟真发出去的是同一个函数排的（服务的 tasks/report-message.ts），不发。
// 飞书画成卡片的样子（标题、正文、注脚），企业微信、钉钉、Slack、Discord、Telegram 是一段文本，通用 JSON 原样给出。

/** 飞书卡片的 lark_md 里只有 **粗体** 常用：预览里画成粗体，不把星号原样摆出来；别的 Markdown 照原文。 */
function boldParts(text: string) {
  return text.split('**').map((part, index) => (index % 2 === 1 ? <strong key={index}>{part}</strong> : part))
}

/** 发出去的文本带 Markdown 记号、渠道里会渲染成格式的预设：预览给原文，不半渲染。 */
const MARKUP = new Set(['discord', 'wecom', 'wecom-bot', 'dingtalk', 'slack'])

export function PushPreviewList({ items }: { items: readonly PushPreview[] }) {
  const { t } = useLingui()
  if (items.length === 0)
    return (
      <p className="kc-task-hint" role="status">
        {t`选的渠道都不在了，没有可预览的消息`}
      </p>
    )
  return (
    <ul className="kc-task-previews" aria-label={t`消息预览`}>
      {items.map((item) => {
        const shape = previewShape(item)
        return (
          <li key={item.id} className="kc-task-preview">
            <span className="kc-task-preview-head">
              <ChannelMark preset={channelPreset(item.preset)} size={20} />
              <strong>{item.name}</strong>
              <span className="kc-task-channel-meta">{presetName(item.preset)}</span>
            </span>
            {MARKUP.has(item.preset) && (
              <span className="kc-task-hint" role="note">
                {t`下面是发出去的原文，渠道里会按格式显示。`}
              </span>
            )}
            {item.truncated && (
              <span className="kc-task-reason" role="note">
                {truncationText(item.truncated)}
              </span>
            )}
            {shape.kind === 'card' ? (
              <div className="kc-task-card">
                <strong className="kc-task-card-title">{shape.title}</strong>
                <p className="kc-task-card-body">{boldParts(shape.body)}</p>
                {shape.notes.map((note) => (
                  <span key={note} className="kc-task-card-note">
                    {note}
                  </span>
                ))}
              </div>
            ) : (
              <pre className={`kc-task-card-body kc-task-raw${shape.kind === 'json' ? ' is-json' : ''}`}>
                {shape.kind === 'text' ? shape.text : shape.json}
              </pre>
            )}
          </li>
        )
      })}
    </ul>
  )
}
