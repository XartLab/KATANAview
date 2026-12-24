// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { MessageDescriptor } from '@lingui/core'
import type { EmailSecurity } from '../../connections/service/monitor'

// 「设置 › 推送渠道 › 邮件」的常见邮箱预设（#3089）：选一个就填好发信服务器、端口、加密方式，用户只填邮箱与授权码。
// 读取于 2026-12-24；官方页没打开、只有二手出处的标「待核对」，不编。
// - QQ 邮箱 smtp.qq.com，SSL 465：待核对（官方帮助 service.mail.qq.com 没读到）。二手出处：阿里云「常用邮箱配置邮件服务器功能」
//   https://help.aliyun.com/zh/document_detail/3043296.html 写的是 587、开 SSL；465 SSL 是 QQ 邮箱设置页「POP3/SMTP 服务」里的常见写法，待核对。
// - 网易 163 smtp.163.com、126 smtp.126.com，SSL 465：待核对（官方帮助 help.mail.163.com 没读到）；上面的阿里云页只写了 163 的 25 端口不加密。
// - Gmail smtp.gmail.com，SSL 465（或 STARTTLS 587），要开两步验证后生成「应用专用密码」：
//   二手出处 https://developer.nylas.com/docs/cookbook/email/gmail-smtp-settings.md（引 Google 的设置步骤「For SSL, enter 465. For TLS, enter 587.」）；
//   Google 官方帮助页没读到，待核对。
// - Outlook.com smtp-mail.outlook.com，STARTTLS 587：https://support.microsoft.com/zh-cn/outlook/pop-imap-and-smtp-settings-for-outlook-com
//   （读到的是 2026-12-07 的存档）。同页写 Outlook.com 要求 OAuth2（新式验证），用户名加密码多半登不上：界面上写明。
// - Microsoft 365（Office 365）smtp.office365.com，STARTTLS 587：待核对（learn.microsoft.com 的「用 Microsoft 365 发邮件」页没读到）；
//   微软在收回 SMTP AUTH 的基本验证，时间表待核对，界面上同样写明可能要管理员开 SMTP AUTH。
// - 阿里邮箱（企业版）smtp.qiye.aliyun.com，SSL 465：https://help.aliyun.com/document_detail/36576.htm（同页写 587 端口暂未开放）。
// - 腾讯企业邮 smtp.exmail.qq.com，SSL 465：待核对；上面的阿里云页写的是 25 端口、SSL 开关均可。

export type EmailPreset = {
  id: string
  name: MessageDescriptor
  host: string
  port: number
  security: EmailSecurity
  /** 填授权码那一栏的提示：这家叫什么、去哪生成。 */
  secretHint: MessageDescriptor
  /** 有已知的坑（要 OAuth、要管理员开）时写一句。 */
  caveat?: MessageDescriptor
}

export const EMAIL_PRESETS: readonly EmailPreset[] = [
  {
    id: 'qq',
    name: msg`QQ 邮箱`,
    host: 'smtp.qq.com',
    port: 465,
    security: 'ssl',
    secretHint: msg`QQ 邮箱：设置 → 账号 → 开启「POP3/SMTP 服务」后生成的授权码，不是 QQ 密码。`,
  },
  {
    id: '163',
    name: msg`网易 163 邮箱`,
    host: 'smtp.163.com',
    port: 465,
    security: 'ssl',
    secretHint: msg`163 邮箱：设置 → POP3/SMTP/IMAP → 开启 SMTP 服务后生成的授权码，不是登录密码。`,
  },
  {
    id: '126',
    name: msg`网易 126 邮箱`,
    host: 'smtp.126.com',
    port: 465,
    security: 'ssl',
    secretHint: msg`126 邮箱：设置 → POP3/SMTP/IMAP → 开启 SMTP 服务后生成的授权码，不是登录密码。`,
  },
  {
    id: 'gmail',
    name: msg`Gmail`,
    host: 'smtp.gmail.com',
    port: 465,
    security: 'ssl',
    secretHint: msg`Gmail：Google 账号开两步验证后，在「应用专用密码」里生成的 16 位密码。`,
  },
  {
    id: 'outlook',
    name: msg`Outlook.com`,
    host: 'smtp-mail.outlook.com',
    port: 587,
    security: 'starttls',
    secretHint: msg`Outlook.com：微软账号的密码或应用密码。`,
    caveat: msg`微软的帮助页写 Outlook.com 要求 OAuth2 登录，用密码可能发不出去；发不出去就换一个邮箱。`,
  },
  {
    id: 'office365',
    name: msg`Microsoft 365（Office 365）`,
    host: 'smtp.office365.com',
    port: 587,
    security: 'starttls',
    secretHint: msg`Microsoft 365：工作账号的密码或应用密码。`,
    caveat: msg`要管理员给这个邮箱开 SMTP 身份验证；微软在收回密码登录，发不出去先问管理员。`,
  },
  {
    id: 'aliyun',
    name: msg`阿里邮箱（企业版）`,
    host: 'smtp.qiye.aliyun.com',
    port: 465,
    security: 'ssl',
    secretHint: msg`阿里邮箱：邮箱密码；开了「三方客户端安全密码」的话填那个。`,
  },
  {
    id: 'exmail',
    name: msg`腾讯企业邮`,
    host: 'smtp.exmail.qq.com',
    port: 465,
    security: 'ssl',
    secretHint: msg`腾讯企业邮：开了安全登录的话，用「客户端专用密码」。`,
  },
]

/** 加密方式的常用端口：换加密方式时，端口还是上一种的常用端口就跟着换（465 SSL、587 STARTTLS、25 不加密，RFC 8314 第 3.3 节与 RFC 6409）。 */
export const DEFAULT_PORT: Record<EmailSecurity, number> = { ssl: 465, starttls: 587, none: 25 }

/** 主机名对得上哪个预设（用户手改了主机就不算）。 */
export const presetOf = (host: string): EmailPreset | undefined =>
  EMAIL_PRESETS.find((preset) => preset.host === host.trim().toLowerCase())

/** 收件人一栏拆成地址（同服务端 alerts/email.ts 的 parseRecipients：逗号、分号含全角、换行、空白），用来数人数、挑出明显不对的。 */
export function splitRecipients(input: string): string[] {
  const seen = new Set<string>()
  return input
    .split(/[,;，；\s]+/)
    .map((item) => item.trim())
    .filter((item) => {
      if (item === '' || seen.has(item.toLowerCase())) return false
      seen.add(item.toLowerCase())
      return true
    })
}

export const looksLikeMailbox = (value: string) => /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/.test(value)
