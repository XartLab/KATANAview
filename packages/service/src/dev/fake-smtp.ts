// SPDX-License-Identifier: AGPL-3.0-only
// 假的 SMTP 收件端（邮件推送渠道的测试与 e2e 用，#3089）：本机一个真的 SMTP 服务器（smtp-server 3.23.1，MIT-0，Nodemailer 同一作者、2026-12-22 还在发版），
// 三种加密都能起：ssl（连上就是 TLS）、starttls（明文连上、提供 STARTTLS）、none（不提供 STARTTLS）。证书是 test-certs/ 里给 localhost / 127.0.0.1 签的自签证书，
// 客户端要信任它得显式传 ca（不关证书校验）。收到的信用 mailparser 拆开（主题、纯文本、HTML），按到达次序留着。不连外网。

import { readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { simpleParser } from 'mailparser'
import { SMTPServer } from 'smtp-server'

export const TEST_CERT = readFileSync(new URL('./test-certs/smtp-localhost-cert.pem', import.meta.url))
const TEST_KEY = readFileSync(new URL('./test-certs/smtp-localhost-key.pem', import.meta.url))

export type ReceivedMail = {
  from: string
  to: string[]
  subject: string
  text: string
  html: string
  /** 登录用的用户名（没登录是 null）。 */
  user: string | null
  /** 连接是不是加密的（SSL 或升级过的 STARTTLS）。 */
  secure: boolean
}

export type FakeSmtp = {
  port: number
  readonly received: ReceivedMail[]
  /** 收件人以这个开头的拒收（550）。 */
  rejectPrefix: string
  /** 等到收到第 n 封（从 1 数）。 */
  waitFor(count: number, timeoutMs?: number): Promise<ReceivedMail>
  close(): Promise<void>
}

export async function startFakeSmtp(
  options: {
    security?: 'ssl' | 'starttls' | 'none'
    user?: string
    password?: string
    /** 各步回话之前先停这么久（造超时）：连上后的问候、MAIL FROM、每个 RCPT TO、收完正文。 */
    delayMs?: { connect?: number; mailFrom?: number; rcptTo?: number; data?: number }
    /** 收完正文后等它才回话（测「结果还没回来」：由测试放行，不靠掐时间）。 */
    dataGate?: Promise<void>
    /** 这一步的头 times 次回这个状态码，之后放行（造「过一会再试」）。 */
    fail?: { step: 'auth' | 'mailFrom' | 'rcptTo'; code: number; times: number }
    /** 回登录结果之前先停这么久（造「测试发送要一会儿」：页面在这期间会刷新渠道列表）。 */
    authDelayMs?: number
    /** 不要求登录（内网或本机的邮件服务器那样）。 */
    authOptional?: boolean
    /** 指定端口（测「重试时服务器起来了」）；不给是系统挑一个空的。 */
    port?: number
  } = {},
): Promise<FakeSmtp> {
  const security = options.security ?? 'starttls'
  const user = options.user ?? 'bot@example.test'
  const password = options.password ?? 'right-code'
  const received: ReceivedMail[] = []
  const waiters: (() => void)[] = []
  const state = { rejectPrefix: 'reject' }
  const delay = (step: 'connect' | 'mailFrom' | 'rcptTo' | 'data', run: () => void) => {
    const ms = options.delayMs?.[step]
    if (ms) setTimeout(run, ms)
    else run()
  }
  let failures = options.fail?.times ?? 0
  const failure = (step: 'auth' | 'mailFrom' | 'rcptTo') => {
    if (options.fail?.step !== step || failures <= 0) return undefined
    failures -= 1
    return Object.assign(new Error('Temporary local error'), { responseCode: options.fail.code })
  }
  const server = new SMTPServer({
    secure: security === 'ssl',
    key: TEST_KEY,
    cert: TEST_CERT,
    logger: false,
    // 本机夹具无需反查客户端，也不模拟公网服务器的问候延迟。
    disableReverseLookup: true,
    greetingDelay: 0,
    // 不加密时也让登录（真服务器多半不让，这里只为测「不加密」这条路通不通）。
    allowInsecureAuth: true,
    authOptional: options.authOptional === true,
    ...(security === 'none' ? { disabledCommands: ['STARTTLS'] } : {}),
    onConnect(_session, callback) {
      delay('connect', () => callback())
    },
    onAuth(auth, _session, callback) {
      const refused = failure('auth')
      if (refused) return callback(refused)
      const answer = () =>
        auth.username === user && auth.password === password
          ? callback(null, { user: auth.username })
          : callback(new Error('Invalid username or password'))
      if (options.authDelayMs) setTimeout(answer, options.authDelayMs)
      else answer()
    },
    onMailFrom(_address, _session, callback) {
      delay('mailFrom', () => callback(failure('mailFrom')))
    },
    onRcptTo(address, _session, callback) {
      delay('rcptTo', () => {
        if (address.address.startsWith(state.rejectPrefix))
          callback(Object.assign(new Error('No such user here'), { responseCode: 550 }))
        else callback(failure('rcptTo'))
      })
    },
    onData(stream, session, callback) {
      void simpleParser(stream).then(
        (mail) => {
          received.push({
            from: session.envelope.mailFrom ? session.envelope.mailFrom.address : '',
            to: session.envelope.rcptTo.map((item) => item.address),
            subject: mail.subject ?? '',
            text: mail.text ?? '',
            html: typeof mail.html === 'string' ? mail.html : '',
            user: typeof session.user === 'string' ? session.user : null,
            secure: session.secure,
          })
          for (const wake of waiters.splice(0)) wake()
          if (options.dataGate) void options.dataGate.then(() => callback())
          else delay('data', () => callback())
        },
        (error: Error) => callback(error),
      )
    },
  })
  // 客户端中途断开（超时测试）时服务器会报错：不当成测试的失败。
  server.on('error', () => {})
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', () => resolve()))
  const port = (server.server.address() as AddressInfo).port
  return {
    port,
    received,
    get rejectPrefix() {
      return state.rejectPrefix
    },
    set rejectPrefix(value) {
      state.rejectPrefix = value
    },
    async waitFor(count, timeoutMs = 5000) {
      const deadline = Date.now() + timeoutMs
      while (received.length < count) {
        if (Date.now() > deadline) throw new Error(`fake SMTP: waited for mail #${count}, got ${received.length}`)
        await new Promise<void>((resolve) => {
          waiters.push(resolve)
          setTimeout(resolve, 50)
        })
      }
      return received[count - 1]!
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
