// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 移植自 TSP（shy3130/tick-stock-panel，MIT，commit e9dd27d）backend/tests/test_notification_adapters.py 的邮件用例
// （STARTTLS 登录与多收件人、校验）；Python 的 monkeypatch smtplib 换成本地起一个真的 SMTP 服务（node:net、node:tls）收信，证明请求真的发出去。
import { readFileSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { TLSSocket, createServer as createTlsServer, type TlsOptions } from 'node:tls'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  buildMessage,
  checkEmail,
  isValidEmail,
  sendEmailText,
  type EmailConfig,
  type EmailDestination,
} from './email.ts'

const key = readFileSync(new URL('../dev/test-certs/okx-proxy-key.pem', import.meta.url))
const cert = readFileSync(new URL('../dev/test-certs/okx-proxy-cert.pem', import.meta.url))
const tlsServerOptions: TlsOptions = { key, cert }

type Mail = { from: string; to: string[]; data: string; auth: string[] }
type Behaviour = {
  auth?: 'PLAIN' | 'LOGIN'
  rejectRcpt?: string
  failAuth?: boolean
  secure?: 'ssl' | 'starttls'
  tempFailFirst?: boolean
  dropAfterData?: boolean
}

const servers: Server[] = []
afterEach(() => {
  for (const server of servers.splice(0)) server.close()
})

/** 一个最小的 SMTP 服务：按命令回应，收下的信记在 mails 里。 */
async function smtp(behaviour: Behaviour = {}) {
  const mails: Mail[] = []
  const connections = { count: 0 }
  const handle = (initial: Socket) => {
    connections.count += 1
    let socket: Socket = initial
    let buffer = ''
    let mail: Mail = { from: '', to: [], data: '', auth: [] }
    let inData = false
    let pendingAuth: 'user' | 'pass' | null = null
    const say = (line: string) => socket.write(`${line}\r\n`)
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      let index: number
      while ((index = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        if (inData) {
          if (line === '.') {
            inData = false
            if (behaviour.tempFailFirst && connections.count === 1) return say('451 try later')
            mails.push(mail)
            mail = { from: '', to: [], data: '', auth: [] }
            say('250 queued')
            if (behaviour.dropAfterData) socket.destroy()
          } else mail.data += `${line.startsWith('..') ? line.slice(1) : line}\r\n`
          continue
        }
        if (pendingAuth) {
          mail.auth.push(Buffer.from(line, 'base64').toString('utf8'))
          if (pendingAuth === 'user') {
            pendingAuth = 'pass'
            say('334 UGFzc3dvcmQ6')
          } else {
            pendingAuth = null
            say(behaviour.failAuth ? '535 bad credentials' : '235 ok')
          }
          continue
        }
        const command = line.split(' ')[0]!.toUpperCase()
        const rest = line.slice(line.indexOf(' ') + 1)
        if (command === 'EHLO') {
          const starttls = behaviour.secure === 'starttls' && !(socket instanceof TLSSocket)
          socket.write(
            `250-localhost\r\n${starttls ? '250-STARTTLS\r\n' : ''}250 AUTH ${behaviour.auth ?? 'PLAIN'}\r\n`,
          )
        } else if (command === 'STARTTLS') {
          say('220 go ahead')
          socket.removeListener('data', onData)
          const secure = new TLSSocket(socket, { isServer: true, ...tlsServerOptions })
          secure.on('data', onData)
          socket = secure
        } else if (command === 'AUTH') {
          if (rest.startsWith('PLAIN ')) {
            mail.auth.push(Buffer.from(rest.slice(6), 'base64').toString('utf8'))
            say(behaviour.failAuth ? '535 bad credentials' : '235 ok')
          } else {
            pendingAuth = 'user'
            say('334 VXNlcm5hbWU6')
          }
        } else if (command === 'MAIL') {
          mail.from = /<(.*)>/.exec(rest)?.[1] ?? ''
          say('250 ok')
        } else if (command === 'RCPT') {
          const to = /<(.*)>/.exec(rest)?.[1] ?? ''
          if (to === behaviour.rejectRcpt) say('550 no such user')
          else {
            mail.to.push(to)
            say('250 ok')
          }
        } else if (command === 'DATA') {
          inData = true
          say('354 go')
        } else if (command === 'QUIT') {
          say('221 bye')
          socket.end()
        } else say('502 not implemented')
      }
    }
    initial.on('data', onData)
    initial.on('error', () => {})
    say('220 localhost ready')
  }
  const server =
    behaviour.secure === 'ssl'
      ? createTlsServer(tlsServerOptions, (socket) => {
          socket.on('error', () => {})
          handle(socket)
        })
      : createServer(handle)
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  return { port, mails, connections }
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
