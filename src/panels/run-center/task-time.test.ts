// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import type { Task, TaskSchedule } from '../../connections/tasks'
import { cronClock, formHint, scheduleWhen } from './task-time'

void activateLocale('zh-CN')

// 运行中心里定时任务的时刻按用户的显示时区写，交易所任务带双时刻（#2220）。
const SUMMER = Date.UTC(2026, 6, 9, 3, 0) // 伦敦 BST（UTC+1）
const WINTER = Date.UTC(2026, 0, 8, 3, 0) // 伦敦 GMT

const task = (trigger: Task['trigger'], schedule: TaskSchedule | null): Pick<Task, 'trigger' | 'schedule'> => ({
  trigger,
  schedule,
})
const cn = task(
  { kind: 'cron', cron: '30 15 * * 1-5', timezone: 'Asia/Shanghai', tradingDays: 'cn' },
  { zone: 'Asia/Shanghai', source: 'explicit', unset: false },
)

describe('cron 的钟面时刻', () => {
  it('分与时都是单个整数才有；步长、范围、列表、越界都没有', () => {
    expect(cronClock('30 15 * * 1-5')).toEqual({ hour: 15, minute: 30 })
    expect(cronClock('0 8 * * *')).toEqual({ hour: 8, minute: 0 })
    for (const cron of ['*/5 * * * *', '0 9,15 * * *', '0 9-11 * * *', '61 8 * * *', '0 24 * * *', '0 8', ''])
      expect(cronClock(cron)).toBeNull()
  })
})

describe('列表里「几点」：显示时区的时刻，交易所任务带双时刻', () => {
  // 「功能不在就会失败」：scheduleWhen 不换算，下面的「你那边」断言立刻红。
  it('交易所任务：15:30 上海 · 你那边 08:30（伦敦夏令），冬令是 07:30，显示时区是上海就只写一个', () => {
    expect(scheduleWhen(cn, 'Europe/London', SUMMER)).toBe('15:30 上海 · 你那边 08:30')
    expect(scheduleWhen(cn, 'Europe/London', WINTER)).toBe('15:30 上海 · 你那边 07:30')
    expect(scheduleWhen(cn, 'Asia/Shanghai', SUMMER)).toBe('15:30 上海')
    expect(scheduleWhen(cn, 'utc', SUMMER)).toBe('15:30 上海 · 你那边 07:30')
  })
  it('没写时区、服务按交易所算的交易日任务，同样带双时刻', () => {
    const unwritten = task(
      { kind: 'cron', cron: '30 15 * * 1-5', tradingDays: 'cn' },
      { zone: 'Asia/Shanghai', source: 'exchange', unset: false },
    )
    expect(scheduleWhen(unwritten, 'America/New_York', SUMMER)).toBe('15:30 上海 · 你那边 03:30')
  })
  it('收盘后：15:05 上海，换成显示时区', () => {
    const after = task({ kind: 'afterClose' }, { zone: 'Asia/Shanghai', source: 'exchange', unset: false })
    expect(scheduleWhen(after, 'Europe/London', SUMMER)).toBe('15:05 上海 · 你那边 08:05')
  })
  it('跟着显示时区的任务：任务的时区就是显示时区时只写一个，换了时区另写你那边的', () => {
    const morning = task({ kind: 'cron', cron: '0 8 * * *' }, { zone: 'Europe/London', source: 'user', unset: false })
    expect(scheduleWhen(morning, 'Europe/London', SUMMER)).toBe('08:00 伦敦')
    expect(scheduleWhen(morning, 'Asia/Tokyo', SUMMER)).toBe('08:00 伦敦 · 你那边 16:00')
  })
  it('服务没收到过显示时区（兜底上海）：标时区未设', () => {
    const unset = task({ kind: 'cron', cron: '0 8 * * *' }, { zone: 'Asia/Shanghai', source: 'fallback', unset: true })
    expect(scheduleWhen(unset, 'Asia/Shanghai', SUMMER)).toBe('08:00 上海 · 时区未设，先按上海算')
  })
  it('没有固定时刻的 cron 只写时区名；手动、事件触发没有；机器的时区不换算；旧服务没给就看任务里明写的', () => {
    const every = task({ kind: 'cron', cron: '0 9,15 * * *' }, { zone: 'Asia/Tokyo', source: 'explicit', unset: false })
    expect(scheduleWhen(every, 'Europe/London', SUMMER)).toBe('Asia/Tokyo')
    expect(scheduleWhen(task({ kind: 'manual' }, null), 'utc', SUMMER)).toBeNull()
    expect(scheduleWhen(task({ kind: 'backfillDone' }, null), 'utc', SUMMER)).toBeNull()
    expect(
      scheduleWhen(
        task(
          { kind: 'cron', cron: '0 8 * * *', timezone: 'local' },
          { zone: 'local', source: 'explicit', unset: false },
        ),
        'utc',
        SUMMER,
      ),
    ).toBe('服务所在机器的时区')
    expect(
      scheduleWhen(task({ kind: 'cron', cron: '30 15 * * 1-5', timezone: 'Asia/Shanghai' }, null), 'utc', SUMMER),
    ).toBe('15:30 上海 · 你那边 07:30')
    expect(scheduleWhen(task({ kind: 'cron', cron: '0 8 * * *' }, null), 'utc', SUMMER)).toBeNull()
  })
})

describe('表单里 cron 下面的提示：按哪个时区读，换成显示时区是几点', () => {
  const draft = { cron: '30 15 * * 1-5', timezone: '', tradingDays: false }
  it('没写时区：按显示时区读', () => {
    expect(formHint(draft, 'Europe/London', SUMMER)).toBe('时刻按你的显示时区：Europe/London（UTC+1）')
    expect(formHint(draft, 'utc', SUMMER)).toBe('时刻按你的显示时区：UTC')
  })
  it('勾了只在 A 股交易日：按交易所的钟，另写你那边几点；显示时区就是上海时不重复', () => {
    expect(formHint({ ...draft, tradingDays: true }, 'Europe/London', SUMMER)).toBe(
      '时刻按交易所的钟：Asia/Shanghai（UTC+8） · 你那边 08:30',
    )
    expect(formHint({ ...draft, tradingDays: true }, 'Asia/Shanghai', SUMMER)).toBe(
      '时刻按交易所的钟：Asia/Shanghai（UTC+8）',
    )
    // 勾了交易日以后输入框里的时区不起作用：照交易所的钟。
    expect(formHint({ ...draft, tradingDays: true, timezone: 'America/New_York' }, 'utc', SUMMER)).toContain(
      'Asia/Shanghai',
    )
  })
  it('明写了时区：按它读；写错了说不认识', () => {
    expect(formHint({ ...draft, timezone: 'America/New_York' }, 'Europe/London', SUMMER)).toBe(
      '时刻按 America/New_York（UTC-4） · 你那边 20:30',
    )
    expect(formHint({ ...draft, timezone: 'Mars/Olympus' }, 'utc', SUMMER)).toBe('不认识这个时区')
  })
})
