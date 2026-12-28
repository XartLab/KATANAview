// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 失败原因这一版只有中文（同 webhook.ts 的说明：服务端还没有界面语言的偏好可读） */
// 推送渠道之邮件（SMTP，#3089，TSP M18）：跟 webhook.ts 同一套「通知 → 渠道」路由（router.ts），渠道互相隔离、超时与重试照 webhook 的规矩。
// 口径参考 TSP backend/app/services/email_adapter.py、services/preferences.py 的 get_email_smtp_config、secrets_store.py 的
// get_email_smtp_password、api/settings.py 的 /preferences/email-smtp 与测试发送（tick-stock-panel@2f9c84f，MIT，2026-12-24 读），
// 只取字段与行为，按本仓库架构重写：
// - 三种加密：ssl（连上就是 TLS，常见 465）、starttls（明文连上再升级，常见 587，服务器不支持就失败，不退回明文）、none（不加密，也不偷偷升级）。
// - 发件人、多个收件人、用户名、授权码。TSP 把授权码存在 data/user_data/secrets.json（0600 明文文件），我们存系统保险箱，视图只回「已设置」。
// - TSP 的失败只回 False、写进后端日志（测试发送回「网络不可达或地址/密钥不正确，详情见后端日志」）；我们把 SMTP 的错误翻成人话
//   （认证失败、连不上、证书不对、收件人被拒、超时……），原因里不带授权码，收件人地址打码。
// SMTP 用 nodemailer 11.1.0（MIT-0，2026-12-24 查的 npm 最新稳定版；选项与错误码读自它自带的 dist/cjs/smtp-connection/index.d.ts、errors.d.ts）。
// 不用它的传输层（createTransport）：非池化的传输 close() 是空的，到点后在途的那一次照样发完，重试就成了同一封信发三遍。
// 这里直接拿 SMTPConnection，到点把这条连接掐掉；信的正文已经交出去、还没等到回话的，发没发出去说不准，不重试。
// 超时与重试照 webhook.ts（#733 第 4 条：单次 5 秒、失败重试 2 次；两次之间 1 秒同 webhook 的 retryDelayMs，依据待 #1724）。
// 一次 SMTP 投递要连接、问候、（升级 TLS）、登录、发信几个来回，5 秒管整次尝试，不是每一步各 5 秒。

import type { ConnectionOptions } from 'node:tls'
import MailComposer from 'nodemailer/lib/mail-composer'
import SMTPConnection from 'nodemailer/lib/smtp-connection'
import type { EmailMessage } from './email-message.ts'
import type { SendResult } from './webhook.ts'

export type EmailSecurity = 'ssl' | 'starttls' | 'none'
export const EMAIL_SECURITIES: readonly EmailSecurity[] = ['ssl', 'starttls', 'none']

/** 邮件渠道：连接与收发件人（都存保险箱，见 store.ts），password 是授权码。 */
export type EmailDestination = {
  name: string
  preset: 'email'
  host: string
  port: number
  security: EmailSecurity
  from: string
  to: readonly string[]
  /** 要登录的服务器：用户名与授权码成对出现；不带就不登录。 */
  login?: { username: string; password: string }
}

// 地址的检查只挡明显填错的（同 TSP 的 is_valid_email：一个 @，域名里有点，没有空白），真假交给对方服务器。
const MAILBOX = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/
const HOST = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$|^\[[0-9A-Fa-f:.]+\]$/

export const isMailbox = (value: string) => MAILBOX.test(value)

/** 收件人一栏：逗号、分号（含全角）、换行、空白分开，去空、去重（不分大小写，留第一次出现的写法）。 */
export function parseRecipients(input: string | readonly string[]): string[] {
  const parts = (typeof input === 'string' ? [input] : input).flatMap((item) => item.split(/[,;，；\s]+/))
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of parts) {
    const value = part.trim()
    if (value === '' || seen.has(value.toLowerCase())) continue
    seen.add(value.toLowerCase())
    out.push(value)
  }
  return out
}

/** 地址打码：a***@qq.com。失败原因、投递记录里只放打码的，免得日志里攒下完整的收件人表。 */
export function maskAddress(address: string): string {
  const at = address.lastIndexOf('@')
  if (at <= 0) return '***'
  return `${address[0]}***${address.slice(at)}`
}

// 每个 @ 前面那一段整个盖掉，只露第一个字：不去猜地址里允许哪些字符，猜漏一个就把地址放出去。
// 前一个地址的域名和隔开两个地址的符号照原样留着（`a@x.test，b@y.test`），好认出是哪家。
const BEFORE_AT = /(?<=@)([\p{L}\p{N}._-]+[^\p{L}\p{N}._\s@-]+)?([^\s@]*)(?=@)|()([^\s@]+)(?=@)/gu

/** 一段文字里像邮箱地址的部分都打码（渠道名会进失败原因、投递记录和事件流）。 */
export const maskAddresses = (text: string) =>
  text.replace(BEFORE_AT, (_all, domain = '', next, _none, first) => `${domain}${(next ?? first).slice(0, 1)}***`)

/** 用户名与授权码：两个都有才登录，两个都空是不登录，只有一个是填漏了。 */
export function loginOf(
  username?: string,
  password?: string,
): { login?: EmailDestination['login'] } | { error: string } {
  if (username && password) return { login: { username, password } }
  if (username) return { error: '填了用户名就要填授权码（QQ、163 等邮箱是「授权码」，不是登录密码）' }
  if (password) return { error: '填了授权码就要填登录用户名' }
  return {}
}

/** 保存前的检查：返回第一条问题（中文），没有问题返回 null。这里是用户自己刚填的，原样点出哪一个地址不对。 */
export function checkEmailDestination(destination: EmailDestination): string | null {
  if (!destination.name.trim()) return '渠道要有名字'
  if (!HOST.test(destination.host)) return '发信服务器要写主机名（如 smtp.qq.com），不带 smtp:// 和端口'
  if (!Number.isInteger(destination.port) || destination.port < 1 || destination.port > 65535)
    return '端口要是 1 到 65535 的整数'
  if (!EMAIL_SECURITIES.includes(destination.security)) return '加密方式只有 SSL、STARTTLS、不加密三种'
  if (!isMailbox(destination.from)) return '发件人地址不对'
  if (destination.to.length === 0) return '至少填一个收件人'
  const bad = destination.to.find((item) => !isMailbox(item))
  if (bad !== undefined) return `收件人地址不对：${bad}`
  if (destination.login && (!destination.login.username || !destination.login.password))
    return '登录要用户名和授权码两样都填'
  return null
}

export type EmailSendOptions = {
  /** 单次尝试（连接到发完）的超时；默认 5000 毫秒（#733，同 webhook.ts）。 */
  timeoutMs?: number
  /** 失败后再试几次；默认 2（#733）。只重试连不上、超时、服务器说「稍后再试」（4xx）这类，认证失败、证书不对、收件人被拒不重试。 */
  retries?: number
  /** 两次之间等多久；默认 1000 毫秒，同 webhook.ts（没有依据的默认值，依据由 #1724 定）。 */
  retryDelayMs?: number
  sleep?: (ms: number) => Promise<void>
  /** 额外的 TLS 选项：测试里信任自签的测试证书（ca），不关证书校验。 */
  tls?: ConnectionOptions
}

type SmtpError = Error & {
  code?: string
  originalCode?: string
  responseCode?: number
  command?: string
  timeoutType?: string
  rejected?: string[]
  rejectedErrors?: { responseCode?: number }[]
}

type Attempt = { ok: true; rejected: string[]; accepted: number } | { ok: false; reason: string; retry: boolean }

const CERT_CODES =
  /^(DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT(_LOCALLY)?|CERT_HAS_EXPIRED|CERT_NOT_YET_VALID|CERT_UNTRUSTED|CERT_REJECTED|ERR_TLS_CERT_ALTNAME_INVALID|HOSTNAME_MISMATCH)$/
const UNREACHABLE = /^(ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ECONNRESET|EPIPE|EADDRNOTAVAIL)$/

const masked = (list: readonly string[]) =>
  list.slice(0, 3).map(maskAddress).join('、') + (list.length > 3 ? ` 等 ${list.length} 个` : '')

/**
 * SMTP 的错误 → 人话。只看 nodemailer 给的错误码、原始错误码与 SMTP 回复码，不拼服务器回复的原文（里面常带地址）。
 * 各分支的错误形状是 2026-12-24 用 smtp-server 3.23.1 在本机逐个造出来量的（email.test.ts 里留着同样的场景）。
 */
export function explainSmtpError(
  error: unknown,
  destination: Pick<EmailDestination, 'port' | 'security'>,
): {
  reason: string
  retry: boolean
} {
  const e = (error ?? {}) as SmtpError
  const code = e.code ?? ''
  const original = e.originalCode ?? ''
  const reply = typeof e.responseCode === 'number' ? e.responseCode : null
  // 4xx 是「这次不行、过一会再试」（RFC 5321 4.2.1），不管出在登录、发件人还是收件人那一步，都不能当成填错了。
  const later = [reply, ...(e.rejectedErrors ?? []).map((item) => item.responseCode)].find(
    (value) => typeof value === 'number' && value >= 400 && value < 500,
  )
  if (later) return { reason: `邮件服务器暂时不收（SMTP ${later}），过一会再试`, retry: true }
  if (code === 'EAUTH' || reply === 535 || reply === 534)
    return {
      reason: '认证失败：用户名或授权码不对（QQ、163、Gmail 等要用邮箱设置里生成的授权码或应用专用密码，不是登录密码）',
      retry: false,
    }
  if (code === 'ENOAUTH' || reply === 530) return { reason: '服务器要求先登录：填上用户名和授权码', retry: false }
  if (CERT_CODES.test(original) || /certificate|altnames/i.test(e.message ?? ''))
    return { reason: '证书不对：服务器的证书不受信任、已过期或跟主机名对不上，检查主机名有没有写错', retry: false }
  if (original === 'ERR_SSL_WRONG_VERSION_NUMBER' || /wrong version number/i.test(e.message ?? ''))
    return {
      reason: `加密方式和端口对不上：端口 ${destination.port} 不是 SSL 端口。465 一般选 SSL，587 选 STARTTLS`,
      retry: false,
    }
  if (code === 'ETLS' && e.command === 'STARTTLS')
    return { reason: '服务器不支持 STARTTLS：换成 SSL（多为 465 端口）', retry: false }
  if (code === 'ETLS') return { reason: '加密握手失败：检查加密方式与端口', retry: true }
  if (code === 'EDNS' || original === 'ENOTFOUND' || original === 'EAI_AGAIN')
    return { reason: '找不到这个发信服务器：主机名写错了，或这台电脑连不上网', retry: original === 'EAI_AGAIN' }
  if (code === 'ETIMEDOUT' || original === 'ETIMEDOUT') {
    const hint =
      e.timeoutType === 'greeting' && destination.security !== 'ssl' && destination.port === 465
        ? '；465 端口一般要选 SSL'
        : ''
    return { reason: `邮件服务器在 5 秒内没有回应（超时）${hint}`, retry: true }
  }
  if (UNREACHABLE.test(original) || code === 'ECONNECTION' || code === 'ESOCKET')
    return { reason: `连不上邮件服务器：检查主机名、端口 ${destination.port} 和网络`, retry: true }
  if (code === 'EENVELOPE' && e.command === 'RCPT TO') {
    const list = e.rejected ?? []
    return {
      reason: `收件人被拒${list.length > 0 ? `：${masked(list)}` : ''}（地址不存在，或服务器不肯转发）`,
      retry: false,
    }
  }
  if (code === 'EENVELOPE' && e.command === 'MAIL FROM')
    return { reason: '发件人被拒：发件人地址要跟登录的邮箱一致', retry: false }
  if (reply !== null && reply >= 500)
    return { reason: `邮件服务器拒收（SMTP ${reply}）：多半是被当成垃圾邮件或超了发送限额`, retry: false }
  return { reason: `发送失败（${code || (error instanceof Error ? error.name : '未知错误')}）`, retry: true }
}

/** SMTPConnection 的选项：三种加密各自对应 secure / requireTLS / ignoreTLS。不开日志（logger: false），授权码不会进任何日志。 */
function connectionOptions(destination: EmailDestination, timeoutMs: number, tls?: ConnectionOptions) {
  return {
    host: destination.host,
    port: destination.port,
    secure: destination.security === 'ssl',
    requireTLS: destination.security === 'starttls',
    ignoreTLS: destination.security === 'none',
    connectionTimeout: timeoutMs,
    greetingTimeout: timeoutMs,
    socketTimeout: timeoutMs,
    dnsTimeout: timeoutMs,
    // close() 直接销毁套接字，不半关着等对方。
    socketCloseTimeout: 0,
    logger: false,
    debug: false,
    ...(tls ? { tls } : {}),
  }
}

/** 连一次、发一封。timeoutMs 管整次尝试：到点销毁连接，这一次之后不会再往服务器写任何东西。 */
function attempt(
  destination: EmailDestination,
  message: EmailMessage,
  timeoutMs: number,
  tls?: ConnectionOptions,
): Promise<Attempt> {
  return new Promise((resolve) => {
    const connection = new SMTPConnection(connectionOptions(destination, timeoutMs, tls))
    let connected = false
    /** 正文整个交给连接了：之后没等到回话，服务器可能已经收下。 */
    let handedOver = false
    let settled = false
    const finish = (result: Attempt) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      connection.close()
      resolve(result)
    }
    const fail = (error: unknown) => {
      if (handedOver && typeof (error as SmtpError).responseCode !== 'number')
        finish({
          ok: false,
          reason: '信已经交给邮件服务器，但没等到它确认（超时或断开）：可能发出去了，不重发，免得收到两封',
          retry: false,
        })
      else finish({ ok: false, ...explainSmtpError(error, destination) })
    }
    const timer = setTimeout(
      () =>
        fail(
          Object.assign(new Error('Timeout'), { code: 'ETIMEDOUT', ...(connected ? {} : { timeoutType: 'greeting' }) }),
        ),
      timeoutMs,
    )
    const send = () => {
      // 内容是我们自己排的文字，不从文件或网址取附件：关掉这两样，免得正文里一个地址变成服务去读本机文件或外网。
      const mail = new MailComposer({
        from: destination.from,
        to: [...destination.to],
        subject: message.subject,
        text: message.text,
        html: message.html,
        disableFileAccess: true,
        disableUrlAccess: true,
      }).compile()
      const body = mail.createReadStream()
      body.once('end', () => {
        handedOver = true
      })
      connection.send(mail.getEnvelope(), body, (error, info) => {
        if (error) return fail(error)
        finish({ ok: true, rejected: (info.rejected ?? []).map(String), accepted: (info.accepted ?? []).length })
      })
    }
    // 出错之后 nodemailer 可能再报一次：一直听着，免得没人接的 error 事件让进程退出。
    connection.on('error', fail)
    connection.once('end', () => fail(Object.assign(new Error('Connection closed'), { code: 'ECONNECTION' })))
    try {
      connection.connect((error) => {
        if (error) return fail(error)
        connected = true
        const { login } = destination
        if (!login) return send()
        // 填了账号而服务器不提供登录：说出来，不悄悄改成不登录发。
        if (!connection.allowsAuth)
          return finish({
            ok: false,
            reason:
              '这个服务器不提供登录：内网或本机的服务器选「其他邮箱」并打开「不需要登录」；别的检查加密方式与端口',
            retry: false,
          })
        connection.login({ user: login.username, pass: login.password }, (refused) => {
          if (refused) return fail(refused)
          send()
        })
      })
    } catch (error) {
      fail(error)
    }
  })
}

/** 发一封；最终失败只返回原因，不抛错（同 sendWebhook：一个渠道失败不影响别的渠道，也不影响告警本身）。原因带渠道名前缀，同 webhook.ts。 */
export async function sendEmail(
  destination: EmailDestination,
  message: EmailMessage,
  options: EmailSendOptions = {},
): Promise<SendResult> {
  const {
    timeoutMs = 5000,
    retries = 2,
    retryDelayMs = 1000,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = options
  const problem = checkEmailDestination(destination)
  // 存下的渠道不会过不了检查；万一过不了，不回显地址。
  if (problem) return { ok: false, attempts: 0, reason: `${destination.name}：渠道设置不完整，删掉重新添加` }
  let last = ''
  for (let attempts = 1; attempts <= retries + 1; attempts++) {
    const result = await attempt(destination, message, timeoutMs, options.tls)
    if (result.ok) {
      // 部分收件人被拒：别的已经收下了，重试会让收下的人收到两封；记成失败（要人看一眼），不重试。
      if (result.rejected.length > 0)
        return {
          ok: false,
          attempts,
          reason: `${destination.name}：部分收件人被拒：${masked(result.rejected)}；另外 ${result.accepted} 个已收下`,
        }
      return { ok: true, attempts }
    }
    last = `${destination.name}：${result.reason}`
    if (!result.retry || attempts > retries) return { ok: false, attempts, reason: last }
    await sleep(retryDelayMs)
  }
  return { ok: false, attempts: retries + 1, reason: last }
}
