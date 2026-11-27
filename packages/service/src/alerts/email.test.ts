// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 移植自 TSP（shy3130/tick-stock-panel，MIT，commit e9dd27d）backend/tests/test_notification_adapters.py 的邮件用例
// （STARTTLS 登录与多收件人、校验）；Python 的 monkeypatch smtplib 换成本地起一个真的 SMTP 服务（node:net、node:tls）收信，证明请求真的发出去。
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { startFakeSmtp, type FakeSmtpBehaviour } from '../dev/fake-smtp.ts'
import {
  buildMessage,
  checkEmail,
  isValidEmail,
  sendEmailText,
  type EmailConfig,
  type EmailDestination,
} from './email.ts'

const servers: { close(): void }[] = []
afterEach(() => {
  for (const server of servers.splice(0)) server.close()
})

async function smtp(behaviour: FakeSmtpBehaviour = {}) {
  const fake = await startFakeSmtp(behaviour)
  servers.push(fake)
  return fake
}

const config = (port: number, patch: Partial<EmailConfig> = {}): EmailConfig => ({
  host: '127.0.0.1',
  port,
  security: 'none',
  username: 'robot@example.com',
  from: '',
  to: ['a@example.com', 'b@example.com'],
  ...patch,
})
const destination = (port: number, patch: Partial<EmailConfig> = {}): EmailDestination => ({
  name: '邮箱',
  config: config(port, patch),
  password: 'SECRET-PASSWORD',
})
const fast = { retryDelayMs: 1, sleep: async () => {}, tls: { rejectUnauthorized: false }, timeoutMs: 3000 }
const decodeBody = (data: string) => {
  const [, body = ''] = data.split('\r\n\r\n')
  return Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8')
}

describe('发送', () => {
  it('明文连接：登录、发给每个收件人，主题与正文是 UTF-8，发件人缺省用登录名', async () => {
    const server = await smtp()
    const result = await sendEmailText(destination(server.port), '涨停：某某', '板块内任一只涨停\n第二行', fast)
    expect(result).toEqual({ ok: true, attempts: 1 })
    expect(server.mails).toHaveLength(1)
    const [mail] = server.mails
    expect(mail!.from).toBe('robot@example.com')
    expect(mail!.to).toEqual(['a@example.com', 'b@example.com'])
    expect(mail!.auth).toEqual(['\u0000robot@example.com\u0000SECRET-PASSWORD'])
    expect(mail!.data).toContain('Subject: =?UTF-8?B?')
    expect(mail!.data).toContain('To: a@example.com, b@example.com')
    expect(decodeBody(mail!.data)).toBe('板块内任一只涨停\n第二行')
  })

  it('服务器只宣布 LOGIN：走 AUTH LOGIN（TSP 用 smtplib.login，自动选）', async () => {
    const server = await smtp({ auth: 'LOGIN' })
    expect(await sendEmailText(destination(server.port), '主题', '正文', fast)).toMatchObject({ ok: true })
    expect(server.mails[0]!.auth).toEqual(['robot@example.com', 'SECRET-PASSWORD'])
  })

  it('STARTTLS：先明文打招呼再升级、升级后再登录发信（TSP test_email_adapter_uses_starttls_login_and_multiple_recipients）', async () => {
    const server = await smtp({ secure: 'starttls' })
    const result = await sendEmailText(
      destination(server.port, { security: 'starttls', from: 'alert@example.com' }),
      '主题',
      '正文',
      fast,
    )
    expect(result).toMatchObject({ ok: true })
    expect(server.mails[0]!.from).toBe('alert@example.com')
    expect(server.mails[0]!.to).toHaveLength(2)
  })

  it('SSL：一上来就是加密连接', async () => {
    const server = await smtp({ secure: 'ssl' })
    expect(await sendEmailText(destination(server.port, { security: 'ssl' }), '主题', '正文', fast)).toMatchObject({
      ok: true,
    })
    expect(server.mails).toHaveLength(1)
  })

  it('点开头的行补点；不写登录名就不登录', async () => {
    const server = await smtp()
    await sendEmailText(
      destination(server.port, { username: '', from: 'alert@example.com' }),
      '主题',
      '.\n..\nend',
      fast,
    )
    expect(server.mails[0]!.auth).toEqual([])
    expect(decodeBody(server.mails[0]!.data)).toBe('.\n..\nend')
  })

  it('认证被拒：不重试，原因只有应答码，没有密码', async () => {
    const server = await smtp({ failAuth: true })
    const result = await sendEmailText(destination(server.port), '主题', '正文', fast)
    expect(result).toEqual({ ok: false, attempts: 1, reason: '邮箱：SMTP 535' })
    expect(JSON.stringify(result)).not.toContain('SECRET-PASSWORD')
    expect(server.connections.count).toBe(1)
  })

  it('收件人被拒（5xx）：不重试', async () => {
    const server = await smtp({ rejectRcpt: 'b@example.com' })
    expect(await sendEmailText(destination(server.port), '主题', '正文', fast)).toMatchObject({
      ok: false,
      attempts: 1,
      reason: '邮箱：SMTP 550',
    })
  })

  it('临时失败（4xx）重试一次后成功', async () => {
    const server = await smtp({ tempFailFirst: true })
    expect(await sendEmailText(destination(server.port), '主题', '正文', fast)).toEqual({ ok: true, attempts: 2 })
    expect(server.mails).toHaveLength(1)
  })

  it('连不上：试满次数，原因里没有主机和端口', async () => {
    const server = await smtp()
    const port = server.port
    for (const item of servers.splice(0)) item.close()
    const result = await sendEmailText(destination(port), '主题', '正文', fast)
    expect(result).toMatchObject({ ok: false, attempts: 2 })
    expect('reason' in result && result.reason).not.toContain('127.0.0.1')
  })

  it('邮件已被接收后连接断了：算成功，不重发（免得收到两封）', async () => {
    const server = await smtp({ dropAfterData: true })
    expect(await sendEmailText(destination(server.port), '主题', '正文', fast)).toEqual({ ok: true, attempts: 1 })
    expect(server.mails).toHaveLength(1)
  })

  it('配置不对的不连网：原因写明', async () => {
    const result = await sendEmailText(destination(1, { to: [] }), '主题', '正文', fast)
    expect(result).toMatchObject({ ok: false, attempts: 0 })
  })
})

describe('校验', () => {
  it('邮箱格式', () => {
    expect(isValidEmail('a@b.com')).toBe(true)
    for (const bad of [
      'a@b',
      'a b@c.com',
      '@b.com',
      'a@@b.com',
      ' a@b.com',
      'a@b.com\r\nBcc: x@y.com',
      'a@.com',
      '"a"@b.com',
    ])
      expect(isValidEmail(bad), bad).toBe(false)
  })

  it('配置的每一项', () => {
    const ok = config(465, { security: 'ssl' })
    expect(checkEmail('n', ok)).toBeNull()
    expect(checkEmail(' ', ok)).toContain('名字')
    expect(checkEmail('n', { ...ok, host: '' })).toContain('服务器')
    expect(checkEmail('n', { ...ok, port: 0 })).toContain('端口')
    expect(checkEmail('n', { ...ok, port: 70_000 })).toContain('端口')
    expect(checkEmail('n', { ...ok, security: 'tls' as never })).toContain('连接方式')
    expect(checkEmail('n', { ...ok, username: 'robot', from: '' })).toContain('发件人')
    expect(checkEmail('n', { ...ok, username: 'robot', from: 'ok@example.com' })).toBeNull()
    expect(checkEmail('n', { ...ok, to: [] })).toContain('收件人')
    expect(checkEmail('n', { ...ok, to: ['nope'] })).toContain('收件人')
  })

  it('邮件原文：用户的文字不会直接进头', () => {
    const text = buildMessage(config(25), '标题\r\nBcc: x@y.com', '正文', 0)
    expect(text).not.toContain('\r\nBcc:')
    expect(text.split('\r\n\r\n')[0]).toContain('Subject: =?UTF-8?B?')
  })
})
