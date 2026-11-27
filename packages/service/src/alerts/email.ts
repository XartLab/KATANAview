// SPDX-License-Identifier: AGPL-3.0-only AND MIT
/* oxlint-disable katana-i18n/no-cjk-literal -- 邮件主题与失败原因这一版只有中文（同 webhook.ts 的说明：服务端还没有界面语言的偏好可读） */
// 告警的邮件推送（#2169）：一条 UTF-8 纯文本邮件，经 SMTP 发出。
// 移植自 TSP（shy3130/tick-stock-panel，MIT，commit e9dd27d，2026-11-27 读）backend/app/services/email_adapter.py：三种连接方式（ssl 直接加密、
// starttls 先明文再升级、none 明文）、发件人缺省用登录名、收件人逐个校验、单次连接 10 秒超时、最多试 2 次、邮件已被接收后退出命令失败不重发（免得收到两封）；
// Python 的 smtplib 换成本文件手写的最小 SMTP 对话（node:net、node:tls），没有加依赖。MIT 全文见 packages/alerts/src/ashare-rules.ts 的文件头。
// 密码是秘密：只在发送时由调用方从密钥保险箱读出来传进来，不进日志、不进返回的原因（原因只写 SMTP 的应答码与固定的话）。

import { connect as netConnect, isIP, type Socket } from 'node:net'
import { connect as tlsConnect, type ConnectionOptions, type TLSSocket } from 'node:tls'
import { randomUUID } from 'node:crypto'

export const EMAIL_SECURITY = ['ssl', 'starttls', 'none'] as const
export type EmailSecurity = (typeof EMAIL_SECURITY)[number]

/** 邮件目的地的非秘密部分（存在 alerts.json 里）；密码在保险箱里。 */
export type EmailConfig = {
  host: string
  port: number
  security: EmailSecurity
  username: string
  /** 发件人；不写用登录名（TSP：from_address 缺省取 username）。 */
  from: string
  to: string[]
}

export type EmailDestination = { name: string; config: EmailConfig; password: string }

export type EmailOptions = {
  /** 单次连接从头到尾的超时；默认 10000 毫秒（TSP 的 timeout=10）。 */
  timeoutMs?: number
  /** 一共试几次；默认 2（TSP 的 _MAX_ATTEMPTS）。 */
  attempts?: number
  retryDelayMs?: number
  sleep?: (ms: number) => Promise<void>
  /** 加密连接的选项（测试里放行自签证书）。 */
  tls?: ConnectionOptions
  /** 此刻（邮件的 Date 头）。 */
  now?: () => number
}

export type EmailResult = { ok: true; attempts: number } | { ok: false; attempts: number; reason: string }

/** 配置检查用的邮箱格式：不依赖库的小校验，照 TSP is_valid_email（一个 @、域名里有点、没有空白）。 */
export function isValidEmail(address: string): boolean {
  const value = address.trim()
  if (value !== address || /[\s<>,;"\r\n]/.test(value) || value.split('@').length !== 2) return false
  const [local, domain] = value.split('@')
  return Boolean(local && domain && domain.includes('.') && !domain.startsWith('.') && !domain.endsWith('.'))
}

/** 保存目的地之前的检查：返回第一条问题（中文），没有问题返回 null。 */
export function checkEmail(name: string, config: EmailConfig, password?: string): string | null {
  if (!name.trim()) return '目的地要有名字'
  if (password === '') return 'SMTP 密码不能是空的'
  if (!config.host.trim() || /[\s/]/.test(config.host)) return 'SMTP 服务器地址不对'
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65_535) return 'SMTP 端口要在 1 到 65535 之间'
  if (!EMAIL_SECURITY.includes(config.security)) return '连接方式只能是 ssl、starttls 或 none'
  const sender = config.from || config.username
  if (!isValidEmail(sender)) return '发件人邮箱不对（不写发件人时用登录名，登录名要是邮箱）'
  if (config.to.length === 0) return '至少要有一个收件人'
  if (config.to.length > 10) return '收件人最多 10 个'
  if (config.to.some((item) => !isValidEmail(item))) return '收件人邮箱不对'
  return null
}

class SmtpError extends Error {
  readonly code: number
  constructor(code: number, message: string) {
    super(message)
    this.code = code
  }
}

/** 一个 SMTP 对话：按行读应答（多行应答的续行是「250-」，末行是「250 」）。 */
function dialog(initial: Socket) {
  let socket: Socket = initial
  let buffer = ''
  let lines: string[] = []
  let failure: Error | null = null
  let ended = false
  let wake: (() => void) | null = null
  const notify = () => {
    const run = wake
    wake = null
    run?.()
  }
  const attach = (next: Socket) => {
    socket = next
    next.setEncoding('utf8')
    next.on('data', (chunk: string) => {
      buffer += chunk
      let index: number
      while ((index = buffer.indexOf('\r\n')) >= 0) {
        lines.push(buffer.slice(0, index))
        buffer = buffer.slice(index + 2)
      }
      notify()
    })
    next.on('error', (error) => {
      failure = error
      notify()
    })
    next.on('close', () => {
      ended = true
      notify()
    })
  }
  attach(initial)

  const read = async (): Promise<{ code: number; text: string }> => {
    const collected: string[] = []
    for (;;) {
      while (lines.length === 0) {
        if (failure) throw failure
        if (ended) throw new Error('connection closed')
        await new Promise<void>((resolve) => {
          wake = resolve
        })
      }
      const line = lines.shift()!
      collected.push(line)
      if (/^\d{3} /.test(line) || /^\d{3}$/.test(line))
        return { code: Number(line.slice(0, 3)), text: collected.join('\n') }
      if (!/^\d{3}-/.test(line)) throw new Error('bad reply')
    }
  }
  return {
    read,
    async expect(allowed: readonly number[]) {
      const reply = await read()
      if (!allowed.includes(reply.code)) throw new SmtpError(reply.code, reply.text)
      return reply
    },
    write: (data: string) => socket.write(data),
    /** STARTTLS 之后换成加密的 socket，丢掉升级前缓冲里的东西（防明文注入）。 */
    upgrade(next: TLSSocket) {
      buffer = ''
      lines = []
      attach(next)
    },
    destroy: () => socket.destroy(),
  }
}

const base64 = (value: string) => Buffer.from(value, 'utf8').toString('base64')
/** 把正文按 76 字符折行（MIME 的 base64 行长）。 */
const fold = (value: string) => value.replace(/(.{76})/g, '$1\r\n')

/** 邮件原文：主题用 RFC 2047 的 base64 编码字，正文 base64，没有任何用户文字直接进头。 */
export function buildMessage(config: EmailConfig, subject: string, body: string, at: number): string {
  const sender = config.from || config.username
  return [
    `From: ${sender}`,
    `To: ${config.to.join(', ')}`,
    `Subject: =?UTF-8?B?${base64(subject)}?=`,
    `Date: ${new Date(at).toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomUUID()}@katana.local>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    fold(base64(body)),
    '',
  ].join('\r\n')
}

async function transact(destination: EmailDestination, message: string, options: EmailOptions): Promise<void> {
  const { config, password } = destination
  const timeoutMs = options.timeoutMs ?? 10_000
  const sender = config.from || config.username
  const tlsOptions: ConnectionOptions = {
    host: config.host,
    port: config.port,
    ...(isIP(config.host) ? {} : { servername: config.host }),
    ...options.tls,
  }
  const raw = config.security === 'ssl' ? tlsConnect(tlsOptions) : netConnect({ host: config.host, port: config.port })
  const talk = dialog(raw)
  const timer = setTimeout(() => talk.destroy(), timeoutMs)
  try {
    await talk.expect([220])
    let hello = await send('EHLO katana.local', [250])
    if (config.security === 'starttls') {
      await send('STARTTLS', [220])
      const secure = tlsConnect({ ...tlsOptions, socket: raw })
      await new Promise<void>((resolve, reject) => {
        secure.once('secureConnect', () => resolve())
        secure.once('error', reject)
      })
      talk.upgrade(secure)
      hello = await send('EHLO katana.local', [250])
    }
    if (config.username) {
      // 服务器宣布的认证方式里有 PLAIN 就用 PLAIN，否则 LOGIN。
      if (/\bAUTH\b[^\n]*\bPLAIN\b/i.test(hello))
        await send(`AUTH PLAIN ${base64(`\u0000${config.username}\u0000${password}`)}`, [235])
      else {
        await send('AUTH LOGIN', [334])
        await send(base64(config.username), [334])
        await send(base64(password), [235])
      }
    }
    await send(`MAIL FROM:<${sender}>`, [250])
    for (const to of config.to) await send(`RCPT TO:<${to}>`, [250, 251])
    await send('DATA', [354])
    // 点开头的行补一个点（SMTP 的透明化），以 CRLF.CRLF 结束。
    const stuffed = message.replace(/\r\n\./g, '\r\n..')
    talk.write(`${stuffed}\r\n.\r\n`)
    await talk.expect([250])
    // 邮件已被接收：退出命令失败不算失败，也不重发（免得收到两封）。
    try {
      talk.write('QUIT\r\n')
      await talk.read()
    } catch {
      /* 已送达 */
    }
  } finally {
    clearTimeout(timer)
    talk.destroy()
  }

  async function send(line: string, allowed: readonly number[]) {
    talk.write(`${line}\r\n`)
    return (await talk.expect(allowed)).text
  }
}

const reasonOf = (error: unknown): string => {
  if (error instanceof SmtpError) return `SMTP ${error.code}`
  // 网络错误的 message 里可能带主机名与地址，只留错误名与错误码。
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  return `请求失败（${error instanceof Error ? error.name : '未知错误'}${code ? ` ${code}` : ''}）`
}

/** 推一封邮件；最终失败只返回原因，不抛错（一个渠道失败不能影响别的渠道，也不能影响告警本身）。 */
export async function sendEmailText(
  destination: EmailDestination,
  subject: string,
  body: string,
  options: EmailOptions = {},
): Promise<EmailResult> {
  const problem = checkEmail(destination.name, destination.config)
  if (problem) return { ok: false, attempts: 0, reason: `${destination.name}：${problem}` }
  const attempts = options.attempts ?? 2
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const message = buildMessage(destination.config, subject, body, (options.now ?? Date.now)())
  let last = ''
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await transact(destination, message, options)
      return { ok: true, attempts: attempt }
    } catch (error) {
      last = `${destination.name}：${reasonOf(error)}`
      // 被服务器拒绝的（认证不对、收件人被拒、5xx）重试也一样，不重试；网络错误与 4xx（临时失败）才再试。
      const permanent = error instanceof SmtpError && error.code >= 500
      if (permanent || attempt === attempts) return { ok: false, attempts: attempt, reason: last }
      await sleep(options.retryDelayMs ?? 1000)
    }
  }
  return { ok: false, attempts, reason: last }
}
