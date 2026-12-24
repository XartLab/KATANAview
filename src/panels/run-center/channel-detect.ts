// SPDX-License-Identifier: AGPL-3.0-only
import type { Destination } from '../../connections/service/monitor'

// 渠道地址贴进来就认类型，用户不选（Apprise 一个地址认出服务的做法）。
// 飞书：open.feishu.cn / open.larksuite.com 的 /open-apis/bot/v2/hook/；企业微信：qyapi.weixin.qq.com/cgi-bin/webhook/send；钉钉：oapi.dingtalk.com/robot/send；
// Slack：hooks.slack.com/services/；Discord：discord.com/api/webhooks；Telegram：bot token 或带 token 的 api.telegram.org 地址。

export type Detected =
  | { preset: Exclude<Destination['preset'], 'wecom-bot'>; secret: string }
  | { preset: null; secret: string }

const TELEGRAM_TOKEN = /^\d{5,}:[A-Za-z0-9_-]{20,}$/
const TELEGRAM_URL = /^https:\/\/api\.telegram\.org\/bot(\d{5,}:[A-Za-z0-9_-]{20,})(?:\/|$)/

export function detectChannel(input: string): Detected {
  const secret = input.trim()
  if (TELEGRAM_TOKEN.test(secret)) return { preset: 'telegram', secret }
  const telegram = TELEGRAM_URL.exec(secret)
  if (telegram) return { preset: 'telegram', secret: telegram[1]! }
  let url: URL
  try {
    url = new URL(secret)
  } catch {
    return { preset: null, secret }
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { preset: null, secret }
  if (/(^|\.)(feishu\.cn|larksuite\.com|larksuite\.cn)$/.test(url.hostname)) return { preset: 'feishu', secret }
  if (url.hostname === 'qyapi.weixin.qq.com' && url.pathname.startsWith('/cgi-bin/webhook/send'))
    return { preset: 'wecom', secret }
  if (url.hostname === 'oapi.dingtalk.com' && url.pathname.startsWith('/robot/send'))
    return { preset: 'dingtalk', secret }
  if (url.hostname === 'hooks.slack.com' && url.pathname.startsWith('/services/')) return { preset: 'slack', secret }
  if (/^(discord|discordapp)\.com$/.test(url.hostname) && url.pathname.startsWith('/api/webhooks/'))
    return { preset: 'discord', secret }
  return { preset: 'json', secret }
}
