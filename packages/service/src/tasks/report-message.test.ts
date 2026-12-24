// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  DISCLAIMER,
  DINGTALK_MAX_BYTES,
  DISCORD_MAX_CHARS,
  FEISHU_MAX_BYTES,
  FULL_TEXT_AT,
  SLACK_MAX_CHARS,
  TELEGRAM_MAX_CHARS,
  WECOM_MAX_BYTES,
  formatReport,
  reportSources,
  reportTradingDay,
  utf8Bytes,
  type ReportMessage,
} from './report-message.ts'
import { WECOM_BOT_MAX_BYTES } from '../alerts/wecom-bot-message.ts'

// 报告推送的排版（#2774）：金样例在 fixtures/report-message/，改了排版就要看着 diff 重写（vp test run -u）。

/** 上海时间 → 毫秒。 */
const shanghai = (iso: string) => Date.parse(`${iso}+08:00`)

describe('标哪个 A 股交易日', () => {
  it('交易日收盘后标当天，盘前早报也标当天', () => {
    expect(reportTradingDay(shanghai('2026-12-04T15:40:00'))).toBe('2026-12-04')
    expect(reportTradingDay(shanghai('2026-12-07T08:31:00'))).toBe('2026-12-07')
  })
  it('周六、周日手动跑标周五（周末没有盘面）', () => {
    expect(reportTradingDay(shanghai('2026-12-05T10:00:00'))).toBe('2026-12-04')
    expect(reportTradingDay(shanghai('2026-12-06T23:59:00'))).toBe('2026-12-04')
  })
  it('按上海的日期，不按 UTC：UTC 周五 17:00 是上海周六 01:00', () => {
    expect(reportTradingDay(Date.UTC(2026, 11, 4, 17, 0))).toBe('2026-12-04')
  })
  it('节假日标节前最后一个交易日（2026 国庆，沪深休市日历）', () => {
    expect(reportTradingDay(shanghai('2026-10-05T16:00:00'))).toBe('2026-09-30')
  })
})

const REPORT = [
  '## 一句话',
  '',
  '情绪回暖，涨停 68 家、跌停 9 家[^dataset:cn.limitUp]，封板率 74%[^dataset:cn.limitUp]。',
  '',
  '## 题材',
  '',
  '- **算力**：连板高度 4 板[^dataset:cn.ladder]',
  '- 北向资金净流入[^external:交易所披露]',
  '',
  '以上只是盘面描述，不是买卖建议。',
].join('\n')

const message = (patch: Partial<ReportMessage> = {}): ReportMessage => ({
  taskId: 't1',
  taskName: 'A 股收盘后复盘',
  runId: 'r1',
  finishedAt: shanghai('2026-12-04T15:41:00'),
  tradingDay: '2026-12-04',
  markdown: REPORT,
  ...patch,
})

const golden = (name: string) => `./fixtures/report-message/${name}.json`
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

describe('来源', () => {
  it('脚注挪到来源行：去重、按出现先后，正文里不留记号', () => {
    const { text, sources } = reportSources(REPORT)
    expect(sources).toEqual([
      { kind: 'dataset', id: 'cn.limitUp' },
      { kind: 'dataset', id: 'cn.ladder' },
      { kind: 'external', title: '交易所披露' },
    ])
    expect(text).not.toContain('[^')
  })
})

describe('各渠道的金样例', () => {
  for (const preset of [
    'feishu',
    'wecom',
    'wecom-bot',
    'dingtalk',
    'slack',
    'discord',
    'telegram',
    'json',
    'email',
  ] as const) {
    it(preset, async () => {
      const out = formatReport({ preset, chatId: '-100123' }, message())!
      expect(out.truncated).toBeNull()
      await expect(json(out.body)).toMatchFileSnapshot(golden(preset))
    })
  }
  it('测试发送：标题前有【测试】，信封里 test 为 true', () => {
    const out = formatReport({ preset: 'json' }, message({ test: true }))!
    expect(out.body).toMatchObject({ test: true, title: '【测试】A 股收盘后复盘｜A 股交易日 2026-12-04' })
  })
  it('不认识的预设回 null（调用方退回通用的一句话）', () => {
    expect(formatReport({ preset: 'sms' }, message())).toBeNull()
  })
  it('邮件（#3089）：主题是报告标题，HTML 的涨跌色跟设置的涨跌约定换（红涨绿跌下 + 号是红）', () => {
    const body = (updown: 'intl' | 'cn') =>
      formatReport({ preset: 'email' }, message({ markdown: '沪指 +1.2%，创业板 -0.8%' }), updown)!.body as {
        subject: string
        text: string
        html: string
      }
    expect(body('cn').subject).toBe('A 股收盘后复盘｜A 股交易日 2026-12-04')
    expect(body('cn').html).toContain('<span style="color:#b3281f;font-weight:600">+1.2%</span>')
    expect(body('intl').html).toContain('<span style="color:#1e7d2c;font-weight:600">+1.2%</span>')
    expect(body('cn').text).toContain(DISCLAIMER)
    expect(body('cn').html).toContain(DISCLAIMER)
  })
  it('Telegram 没填 chatId 抛错', () => {
    expect(() => formatReport({ preset: 'telegram' }, message())).toThrow()
  })
})

describe('超长按渠道上限截，写明截了多少、全文去哪看', () => {
  // 一份很长的复盘：中文、带 emoji（代理对），每段带一个脚注。
  const long = Array.from(
    { length: 400 },
    (_, index) => `第 ${index + 1} 段：板块轮动 🚀 明显，成交额放大[^dataset:cn.board${index % 12}]。`,
  ).join('\n')
  const total = reportSources(long).text.length

  it('Discord：不超过 2000 字，标题、来源行、合规行都在', async () => {
    const out = formatReport({ preset: 'discord' }, message({ markdown: long }))!
    const content = (out.body as { content: string }).content
    expect(content.length).toBeLessThanOrEqual(DISCORD_MAX_CHARS)
    expect(content.startsWith('A 股收盘后复盘｜A 股交易日 2026-12-04')).toBe(true)
    expect(content).toContain(`正文共 ${total} 字`)
    expect(content).toContain(FULL_TEXT_AT)
    expect(content).toContain('来源：cn.board0、')
    expect(content).toContain('等 12 个')
    expect(content.endsWith(DISCLAIMER)).toBe(true)
    expect(out.truncated).toEqual({ total, kept: expect.any(Number), limit: '2000 字' })
    // 留得尽量多：再多一个字就超（离上限不到一段截断说明那么远）
    expect(DISCORD_MAX_CHARS - content.length).toBeLessThan(10)
    await expect(json(out.body)).toMatchFileSnapshot(golden('discord-long'))
  })

  it('Telegram：不超过 4096 字', async () => {
    const out = formatReport({ preset: 'telegram', chatId: '-100123' }, message({ markdown: long }))!
    const text = (out.body as { text: string }).text
    expect(text.length).toBeLessThanOrEqual(TELEGRAM_MAX_CHARS)
    expect(text).toContain(FULL_TEXT_AT)
    expect(out.truncated?.limit).toBe('4096 字')
    await expect(json(out.body)).toMatchFileSnapshot(golden('telegram-long'))
  })

  it('企业微信：content 不超过 4096 字节；钉钉：整个请求体不超过 20000 字节；Slack：不超过 4000 字', () => {
    const wecom = formatReport({ preset: 'wecom' }, message({ markdown: long }))!
    const content = (wecom.body as { markdown: { content: string } }).markdown.content
    expect(utf8Bytes(content)).toBeLessThanOrEqual(WECOM_MAX_BYTES)
    expect(content).toContain(FULL_TEXT_AT)
    expect(content.endsWith(DISCLAIMER)).toBe(true)
    expect(wecom.truncated?.limit).toBe('4096 字节')

    // 智能机器人（#3104）：上限 20480 字节，比群机器人宽。
    const longest = Array.from({ length: 6 }, () => long).join('\n')
    const bot = formatReport({ preset: 'wecom-bot' }, message({ markdown: longest }))!
    const botContent = (bot.body as { markdown: { content: string } }).markdown.content
    expect(utf8Bytes(botContent)).toBeLessThanOrEqual(WECOM_BOT_MAX_BYTES)
    expect(utf8Bytes(botContent)).toBeGreaterThan(WECOM_MAX_BYTES)
    expect(botContent).toContain(FULL_TEXT_AT)
    expect(bot.truncated?.limit).toBe('20480 字节')

    const longer = Array.from({ length: 6 }, () => long).join('\n')
    const dingtalk = formatReport({ preset: 'dingtalk' }, message({ markdown: longer }))!
    expect(utf8Bytes(JSON.stringify(dingtalk.body))).toBeLessThanOrEqual(DINGTALK_MAX_BYTES)
    expect((dingtalk.body as { markdown: { title: string } }).markdown.title).toBe(
      'A 股收盘后复盘｜A 股交易日 2026-12-04',
    )
    expect(dingtalk.truncated?.limit).toBe('20000 字节')

    const slack = formatReport({ preset: 'slack' }, message({ markdown: long }))!
    const text = (slack.body as { text: string }).text
    expect(text.length).toBeLessThanOrEqual(SLACK_MAX_CHARS)
    expect(text).toContain(FULL_TEXT_AT)
    expect(slack.truncated?.limit).toBe('4000 字')
  })

  it('Slack 的 mrkdwn：粗体是单星号，标题行改成粗体', () => {
    const out = formatReport({ preset: 'slack' }, message())!
    const text = (out.body as { text: string }).text
    expect(text).toContain('*一句话*')
    expect(text).toContain('- *算力*：连板高度 4 板')
    expect(text).not.toContain('**')
  })

  it('飞书：整个请求体不超过 20000 字节，截断说明在卡片正文末尾，来源与合规行在注脚里', () => {
    const longer = Array.from({ length: 6 }, () => long).join('\n')
    const out = formatReport({ preset: 'feishu' }, message({ markdown: longer }))!
    expect(utf8Bytes(JSON.stringify(out.body))).toBeLessThanOrEqual(FEISHU_MAX_BYTES)
    expect(utf8Bytes(JSON.stringify(out.body))).toBeGreaterThan(FEISHU_MAX_BYTES - 200)
    const card = (out.body as { card: { elements: Record<string, any>[] } }).card
    expect(card.elements[0]!.text.content).toMatch(/正文共 \d+ 字，这里只放了前 \d+ 字）全文见 KATANAview$/)
    expect(card.elements[2]!.elements[1].content).toBe(DISCLAIMER)
    expect(out.truncated?.limit).toBe('20000 字节')
  })

  it('不把 emoji 切成半个', () => {
    const emoji = '🚀'.repeat(3000)
    const out = formatReport({ preset: 'discord' }, message({ markdown: emoji }))!
    const content = (out.body as { content: string }).content
    expect(content).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
  })

  it('通用 JSON 不截：信封里是原文', () => {
    const out = formatReport({ preset: 'json' }, message({ markdown: long }))!
    expect(out.truncated).toBeNull()
    expect((out.body as { markdown: string }).markdown).toBe(long)
  })
})

describe('字节数', () => {
  it('ASCII 1、中文 3、emoji 4', () => {
    expect(utf8Bytes('a中🚀')).toBe(8)
  })
})
