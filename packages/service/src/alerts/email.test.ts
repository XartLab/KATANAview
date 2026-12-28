// SPDX-License-Identifier: AGPL-3.0-only
import { createServer } from 'node:net'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { startFakeSmtp, TEST_CERT, type FakeSmtp } from '../dev/fake-smtp.ts'
import {
  checkEmailDestination,
  loginOf,
  maskAddress,
  maskAddresses,
  parseRecipients,
  sendEmail,
  type EmailDestination,
  type EmailSecurity,
} from './email.ts'
import { eventEmail, markdownToHtml, toneColors } from './email-message.ts'

// 邮件渠道（#3089）：本机起真的 SMTP 收件端（dev/fake-smtp.ts），三种加密都走一遍；失败原因是人话、不带授权码与完整地址；只重试该重试的。不连外网。

const PASSWORD = 'right-code'
const trust = { ca: TEST_CERT }
const message = { subject: '[KATANA] 价格告警：600519.XSHG', text: '纯文本正文', html: '<p>HTML 正文</p>' }
const servers: FakeSmtp[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

async function smtp(options: Parameters<typeof startFakeSmtp>[0] = {}) {
  const server = await startFakeSmtp(options)
  servers.push(server)
  return server
}

const destination = (
  port: number,
  security: EmailSecurity,
  patch: Partial<EmailDestination> = {},
): EmailDestination => ({
  name: '我的邮箱',
  preset: 'email',
  host: 'localhost',
  port,
  security,
  from: 'bot@example.test',
  to: ['me@example.test', 'you@example.test'],
  login: { username: 'bot@example.test', password: PASSWORD },
  ...patch,
})

const fast = { retryDelayMs: 0, sleep: async () => {}, tls: trust }

describe('三种加密都能发到', () => {
  for (const security of ['ssl', 'starttls', 'none'] as const) {
    it(`${security}：收件端收到主题、纯文本、HTML，发给每个收件人`, async () => {
      const server = await smtp({ security })
      const result = await sendEmail(destination(server.port, security), message, fast)
      expect(result).toEqual({ ok: true, attempts: 1 })
      const mail = await server.waitFor(1)
      expect(mail).toMatchObject({
        subject: message.subject,
        from: 'bot@example.test',
        to: ['me@example.test', 'you@example.test'],
        user: 'bot@example.test',
        // 不加密就真的没加密（ignoreTLS：服务器提供 STARTTLS 也不升级——none 的收件端干脆不提供）；另两种连接是加密的。
        secure: security !== 'none',
      })
      expect(mail.text.trim()).toBe('纯文本正文')
      expect(mail.html).toContain('HTML 正文')
    })
  }

  it('none 不偷偷升级：收件端提供 STARTTLS 也走明文', async () => {
    const server = await smtp({ security: 'starttls' })
    expect(await sendEmail(destination(server.port, 'none'), message, fast)).toMatchObject({ ok: true })
    expect((await server.waitFor(1)).secure).toBe(false)
  })
})

describe('失败原因是人话，只重试该重试的', () => {
  it('授权码不对：认证失败，只试一次', async () => {
    const server = await smtp({ security: 'ssl' })
    const result = await sendEmail(
      destination(server.port, 'ssl', { login: { username: 'bot@example.test', password: 'wrong-code' } }),
      message,
      fast,
    )
    expect(result).toMatchObject({ ok: false, attempts: 1 })
    expect(!result.ok && result.reason).toMatch(/^我的邮箱：认证失败：用户名或授权码不对/)
    expect(JSON.stringify(result)).not.toContain('wrong-code')
  })

  it('服务器要登录而没填用户名：说要先登录', async () => {
    const server = await smtp({ security: 'none' })
    const result = await sendEmail(destination(server.port, 'none', { login: undefined }), message, fast)
    expect(!result.ok && result.reason).toContain('服务器要求先登录')
  })

  it('证书不受信任（没给 ca）：证书不对，不重试', async () => {
    const server = await smtp({ security: 'ssl' })
    const result = await sendEmail(destination(server.port, 'ssl'), message, { ...fast, tls: undefined })
    expect(result).toMatchObject({ ok: false, attempts: 1 })
    expect(!result.ok && result.reason).toContain('证书不对')
  })

  it('主机名跟证书对不上：证书不对', async () => {
    const server = await smtp({ security: 'ssl' })
    // 证书签给 localhost；按另一个主机名去核对（SNI 与校验都用 servername），就是「证书跟主机名对不上」。
    const result = await sendEmail(destination(server.port, 'ssl'), message, {
      ...fast,
      tls: { ...trust, servername: 'smtp.other.example' },
    })
    expect(!result.ok && result.reason).toContain('证书不对')
  })

  it('SSL 连到 STARTTLS 的端口：加密方式和端口对不上', async () => {
    const server = await smtp({ security: 'starttls' })
    const result = await sendEmail(destination(server.port, 'ssl'), message, fast)
    expect(!result.ok && result.reason).toContain('加密方式和端口对不上')
  })

  it('选了 STARTTLS 而服务器不支持：不退回明文，说换 SSL', async () => {
    const server = await smtp({ security: 'none' })
    const result = await sendEmail(destination(server.port, 'starttls'), message, fast)
    expect(!result.ok && result.reason).toContain('服务器不支持 STARTTLS')
    expect(server.received).toEqual([])
  })

  it('收件人全被拒：说哪几个（打码），不重试', async () => {
    const server = await smtp({ security: 'none' })
    const result = await sendEmail(
      destination(server.port, 'none', { to: ['reject-a@example.test', 'reject-b@example.test'] }),
      message,
      fast,
    )
    expect(result).toMatchObject({ ok: false, attempts: 1 })
    expect(!result.ok && result.reason).toContain('收件人被拒：r***@example.test、r***@example.test')
    expect(JSON.stringify(result)).not.toContain('reject-a@')
  })

  it('部分收件人被拒：别的照收，记成失败、不重发', async () => {
    const server = await smtp({ security: 'none' })
    const result = await sendEmail(
      destination(server.port, 'none', { to: ['reject-a@example.test', 'me@example.test'] }),
      message,
      fast,
    )
    expect(result).toMatchObject({ ok: false, attempts: 1 })
    expect(!result.ok && result.reason).toContain('部分收件人被拒：r***@example.test；另外 1 个已收下')
    expect(server.received).toHaveLength(1)
  })

  it('连不上（端口没人听）：说连不上，重试 2 次', async () => {
    const port = await freePort()
    const result = await sendEmail(destination(port, 'none'), message, fast)
    expect(result).toMatchObject({ ok: false, attempts: 3 })
    expect(!result.ok && result.reason).toContain('连不上邮件服务器')
  })

  it('超时：每次在限时内放弃，重试 2 次后说超时', async () => {
    const server = await smtp({ security: 'none', delayMs: { mailFrom: 2000 } })
    const started = Date.now()
    const result = await sendEmail(destination(server.port, 'none'), message, { ...fast, timeoutMs: 300 })
    expect(result).toMatchObject({ ok: false, attempts: 3 })
    expect(!result.ok && result.reason).toContain('没有回应（超时）')
    // 三次各 300 毫秒左右，不等收件端那 2 秒。
    expect(Date.now() - started).toBeLessThan(1900)
  })

  it('第一次连不上、重试时服务器起来了：第二次发成，等的是设定的间隔', async () => {
    const port = await freePort()
    const waits: number[] = []
    const result = await sendEmail(destination(port, 'none'), message, {
      ...fast,
      retryDelayMs: 1000,
      sleep: async (ms) => {
        waits.push(ms)
        if (waits.length === 1) servers.push(await startFakeSmtpOn(port))
      },
    })
    expect(result).toEqual({ ok: true, attempts: 2 })
    expect(waits).toEqual([1000])
  })

  it('原因里不带授权码', async () => {
    const results = []
    const server = await smtp({ security: 'ssl' })
    results.push(
      await sendEmail(
        destination(server.port, 'ssl', { login: { username: 'bot@example.test', password: 'p@ss-SECRET' } }),
        message,
        fast,
      ),
    )
    results.push(
      await sendEmail(
        destination(await freePort(), 'none', { login: { username: 'bot@example.test', password: 'p@ss-SECRET' } }),
        message,
        fast,
      ),
    )
    for (const result of results) expect(JSON.stringify(result)).not.toContain('p@ss-SECRET')
  })
})

describe('超时就掐掉这次连接：不会迟到投递，也不会发两遍', () => {
  // 每一步都没超过 350 毫秒，加起来超了（#3093 评审：原来三次尝试的信最后全到了）。
  for (const security of ['ssl', 'starttls', 'none'] as const)
    it(`${security}：总时间超限时，收件端一封都收不到`, async () => {
      const server = await smtp({ security, delayMs: { connect: 150, mailFrom: 150, rcptTo: 150 } })
      const result = await sendEmail(destination(server.port, security), message, { ...fast, timeoutMs: 350 })
      expect(result).toMatchObject({ ok: false, attempts: 3 })
      await new Promise((resolve) => setTimeout(resolve, 900))
      expect(server.received).toEqual([])
    })

  it('正文已经交出去、确认迟迟不来：不重发，说清可能发出去了', async () => {
    const server = await smtp({ security: 'none', delayMs: { data: 1000 } })
    const result = await sendEmail(destination(server.port, 'none'), message, { ...fast, timeoutMs: 300 })
    expect(result).toMatchObject({ ok: false, attempts: 1 })
    expect(!result.ok && result.reason).toContain('可能发出去了')
    await new Promise((resolve) => setTimeout(resolve, 900))
    expect(server.received).toHaveLength(1)
  })
})

describe('临时失败（4xx）要重试', () => {
  for (const step of ['auth', 'mailFrom', 'rcptTo'] as const)
    it(`${step} 第一次回临时错误：第二次发成`, async () => {
      const code = step === 'auth' ? 454 : 451
      const server = await smtp({ security: 'none', fail: { step, code, times: 1 } })
      const to = ['me@example.test']
      const result = await sendEmail(destination(server.port, 'none', { to }), message, fast)
      expect(result).toEqual({ ok: true, attempts: 2 })
      expect(server.received).toHaveLength(1)
    })

  it('一直是临时错误：试满 3 次，说暂时不收，不说地址不对', async () => {
    const server = await smtp({ security: 'none', fail: { step: 'mailFrom', code: 451, times: 9 } })
    const result = await sendEmail(destination(server.port, 'none'), message, fast)
    expect(result).toMatchObject({
      ok: false,
      attempts: 3,
      reason: '我的邮箱：邮件服务器暂时不收（SMTP 451），过一会再试',
    })
  })
})

describe('收件人与检查', () => {
  it('收件人一栏：逗号、分号（含全角）、换行、空白都能分，去重不分大小写', () => {
    expect(parseRecipients('a@x.cn, b@x.cn；c@x.cn\nA@x.cn  d@x.cn,,')).toEqual([
      'a@x.cn',
      'b@x.cn',
      'c@x.cn',
      'd@x.cn',
    ])
    expect(parseRecipients(['a@x.cn', ' b@x.cn '])).toEqual(['a@x.cn', 'b@x.cn'])
  })

  it('打码只留首字母与域名', () => {
    expect(maskAddress('someone@qq.com')).toBe('s***@qq.com')
    expect(maskAddress('nope')).toBe('***')
    expect(maskAddresses('告警 someone@qq.com 2')).toBe('告警 s***@qq.com 2')
    expect(maskAddresses(maskAddresses('someone@qq.com'))).toBe('s***@qq.com')
  })

  it('保存前挡住明显填错的', () => {
    const ok = destination(465, 'ssl')
    expect(checkEmailDestination(ok)).toBeNull()
    expect(checkEmailDestination({ ...ok, host: 'smtp://smtp.qq.com' })).toContain('主机名')
    expect(checkEmailDestination({ ...ok, port: 70000 })).toContain('端口')
    expect(checkEmailDestination({ ...ok, to: [] })).toContain('至少填一个收件人')
    expect(checkEmailDestination({ ...ok, to: ['a@x.cn', 'not-an-address'] })).toBe('收件人地址不对：not-an-address')
    expect(checkEmailDestination({ ...ok, from: 'bot' })).toBe('发件人地址不对')
    expect(checkEmailDestination({ ...ok, login: { username: 'bot@example.test', password: '' } })).toContain(
      '两样都填',
    )
    expect(checkEmailDestination({ ...ok, login: undefined })).toBeNull()
    expect(loginOf('a', 'b')).toEqual({ login: { username: 'a', password: 'b' } })
    expect(loginOf(undefined, undefined)).toEqual({})
    expect(loginOf('a', undefined)).toMatchObject({ error: expect.stringContaining('填了用户名就要填授权码') })
    expect(loginOf(undefined, 'b')).toMatchObject({ error: expect.stringContaining('登录用户名') })
  })
})

describe('邮件内容', () => {
  const input = {
    text: '[需要处理] 价格告警：600519.XSHG 价格告警触发',
    title: '价格告警',
    code: 'alert.price',
    escalated: false,
    count: 1,
    events: [
      {
        subject: '600519.XSHG',
        detail: '最新价 1700（上穿 1690）',
        at: Date.UTC(2026, 11, 26, 2),
        tone: 'up' as const,
      },
    ],
  }

  it('主题写事件标题与 A 股交易日（周六算到周五）；纯文本与 HTML 都有来源与「仅供参考」', () => {
    const mail = eventEmail(input, 'cn')
    expect(mail.subject).toBe('[KATANA] 价格告警：600519.XSHG｜A 股交易日 2026-12-25')
    for (const part of [mail.text, mail.html]) {
      expect(part).toContain('来源：KATANAview 本机服务')
      expect(part).toContain('仅供参考')
    }
  })

  it('时刻：A 股写北京时间，别的写 UTC，精确到分', () => {
    expect(eventEmail(input, 'cn').html).toContain('2026-12-26 10:00 北京时间')
    const crypto = eventEmail({ ...input, events: [{ ...input.events[0]!, subject: 'BTCUSDT.OKX' }] }, 'cn')
    expect(crypto.html).toContain('2026-12-26 02:00 UTC')
  })

  it('不是 A 股的品种不写交易日', () => {
    expect(eventEmail({ ...input, events: [{ ...input.events[0]!, subject: 'BTCUSDT.OKX' }] }, 'cn').subject).toBe(
      '[KATANA] 价格告警：BTCUSDT.OKX',
    )
  })

  it('涨的行用涨色：跟设置走，红涨绿跌下是红、绿涨红跌下是绿', () => {
    expect(eventEmail(input, 'cn').html).toContain(`color:${toneColors('cn').up}`)
    expect(toneColors('cn').up).toBe('#b3281f')
    expect(eventEmail(input, 'intl').html).toContain(`color:${toneColors('intl').up}`)
    expect(toneColors('intl').up).toBe('#1e7d2c')
  })

  it('报告的 Markdown：标题、列表、粗体排成 HTML，带号的百分比上涨跌色，尖括号转义', () => {
    const html = markdownToHtml('# 盘后\n- 沪指 **+1.2%**\n- 创业板 -0.8%\n<script>x</script>', 'cn')
    expect(html).toContain('<h3')
    expect(html).toContain('<li>沪指 <strong><span style="color:#b3281f;font-weight:600">+1.2%</span></strong></li>')
    expect(html).toContain('<span style="color:#1e7d2c;font-weight:600">-0.8%</span>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>')
  })
})

/** 一个此刻没人听的本机端口。 */
async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', () => resolve()))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return port
}

async function startFakeSmtpOn(port: number): Promise<FakeSmtp> {
  return startFakeSmtp({ security: 'none', port })
}
