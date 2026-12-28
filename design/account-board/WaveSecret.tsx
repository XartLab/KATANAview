// SPDX-License-Identifier: AGPL-3.0-only
// 对照工作台 Channels.tsx 与 ChannelsSettingsPage.tsx（2026-12-23）。白板只用纯函数识别渠道。
import { useState } from 'react'
import {
  Button,
  Cluster,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  PasswordInput,
  type PasswordInputProps,
  Stack,
  Tag,
  useFieldControl,
} from '@katana-ui/react'
import { detectChannel } from '../../src/panels/run-center/channel-detect'

const exampleAddress = 'https://open.feishu.cn/open-apis/bot/v2/hook/INVALID-DEMO'
const exampleKey = 'DEMO-INVALID-KEY'
const channels = {
  feishu: '飞书',
  wecom: '企业微信',
  dingtalk: '钉钉',
  slack: 'Slack',
  discord: 'Discord',
  telegram: 'Telegram',
  json: '通用 JSON',
}

function SecretInput(props: PasswordInputProps) {
  const control = useFieldControl()
  return <PasswordInput {...props} {...control} />
}

export function WaveSecret({ id }: { id: string }) {
  const [address, setAddress] = useState(exampleAddress)
  const [secret, setSecret] = useState(exampleKey)
  const [revision, setRevision] = useState(0)
  const [tested, setTested] = useState(false)
  if (id !== 'next-secret') return null

  const { preset } = detectChannel(address)
  const canSign = preset === 'feishu' || preset === 'dingtalk'
  const reset = (restore: boolean) => {
    setAddress(restore ? exampleAddress : '')
    setSecret(restore ? exampleKey : '')
    setTested(!restore)
    // PasswordInput 自管明文可见性，恢复示例或结束模拟时重新遮挡。
    setRevision((n) => n + 1)
  }

  return (
    <Stack className="wave-secret" gap="space-4" role="group" aria-label="通知渠道">
      <Cluster gap="space-2">
        <strong>通知渠道</strong>
        <Tag tone="warn">模拟</Tag>
        <span>不保存、不发送。请勿输入真实密钥。</span>
      </Cluster>
      <FieldGroup key={revision}>
        <Field invalid={address.trim() !== '' && !preset}>
          <FieldLabel>机器人地址</FieldLabel>
          <SecretInput
            labels={{ toggle: '显示或隐藏机器人地址' }}
            placeholder="Webhook 地址或 Telegram Bot Token"
            value={address}
            onChange={(event) => {
              setAddress(event.target.value)
              setSecret('')
              setTested(false)
            }}
          />
          <FieldDescription role="status">
            {preset
              ? `识别为${channels[preset]}`
              : address.trim()
                ? '无法识别，请检查地址是否完整。'
                : '请使用无效示例地址。'}
          </FieldDescription>
        </Field>
        {canSign && (
          <Field>
            <FieldLabel>签名密钥（可选）</FieldLabel>
            <SecretInput
              labels={{ toggle: '显示或隐藏签名密钥' }}
              placeholder="未开启签名校验可留空"
              value={secret}
              onChange={(event) => setSecret(event.target.value)}
            />
            <FieldDescription>
              {preset === 'feishu' ? '仅飞书机器人开启签名校验时填写。' : '钉钉开启加签时填写以 SEC 开头的密钥。'}
              更换地址会清空密钥。
            </FieldDescription>
          </Field>
        )}
      </FieldGroup>
      <Cluster justify="between">
        <span role="status">
          {tested ? '模拟完成，输入已清空。' : preset === 'telegram' ? '白板不连接 Telegram 查找对话。' : null}
        </span>
        <Cluster gap="space-2">
          <Button type="button" size="sm" onClick={() => reset(true)}>
            恢复示例
          </Button>
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={!preset || preset === 'telegram'}
            onClick={() => reset(false)}
          >
            模拟保存并测试
          </Button>
        </Cluster>
      </Cluster>
    </Stack>
  )
}
