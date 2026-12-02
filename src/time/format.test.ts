// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import { setDisplayZone } from './current'
import {
  agentTime,
  formatDate,
  formatDateTime,
  formatDayMinute,
  formatFileStamp,
  formatHourMinute,
  formatIso,
  formatMonthDayMinute,
  formatTime,
  sameDay,
} from './format'
import { chartZone, datasetZone, decodeDisplayZone, zoneLabel, zoneShort } from './zone'

const utc = (text: string) => Date.parse(`${text}Z`)

// 还原 TZ 不能用 delete：Node 只在给 TZ 赋值时重置时区，delete 之后进程仍停在上一个时区（2026-11-13 本机 Node v26.12.1 实测）。
// 单测共用 worker（isolate: false），停在 America/New_York 会让后跑的文件按纽约时间断言失败（#1829）。所以没设 TZ 时还原成开跑前的系统时区名。
const savedTz = process.env.TZ ?? new Intl.DateTimeFormat().resolvedOptions().timeZone
afterEach(() => {
  setDisplayZone('local')
  process.env.TZ = savedTz
})

describe('时间的写法：同一刻按显示时区写', () => {
  const time = utc('2026-10-08T01:05:07.042')

  it('UTC 与上海差 8 小时，跨日时日期跟着变', () => {
    expect(formatDateTime(time, 'utc')).toBe('2026-10-08 01:05:07')
    expect(formatDateTime(time, 'Asia/Shanghai')).toBe('2026-10-08 09:05:07')
    expect(formatDateTime(utc('2026-10-08T20:00'), 'Asia/Shanghai')).toBe('2026-10-09 04:00:00')
    expect(formatDateTime(time, 'America/New_York')).toBe('2026-10-07 21:05:07')
  })

  it('各种长度的写法', () => {
    expect(formatTime(time, false, 'utc')).toBe('01:05:07')
    expect(formatTime(time, true, 'utc')).toBe('01:05:07.042')
    expect(formatHourMinute(time, 'Asia/Shanghai')).toBe('09:05')
    expect(formatDayMinute(utc('2026-01-05T00:00'), 'Asia/Shanghai')).toBe('1月5日 08:00')
    expect(formatMonthDayMinute(time, 'utc')).toBe('10-08 01:05')
    expect(formatDate(utc('2026-12-31T20:00'), 'Asia/Shanghai')).toBe('2027-01-01')
    expect(formatFileStamp(time, 'Asia/Shanghai')).toBe('20261008-0905')
  })

  it('省略 zone 取全局显示时区，换了全局立刻跟着换', () => {
    setDisplayZone('utc')
    expect(formatTime(time)).toBe('01:05:07')
    setDisplayZone('Asia/Shanghai')
    expect(formatTime(time)).toBe('09:05:07')
    expect(formatDateTime(time)).toBe('2026-10-08 09:05:07')
  })

  it('UTC 与本地互换：本地跟着电脑的时区，换了电脑时区文字就变', () => {
    process.env.TZ = 'Asia/Shanghai'
    expect(formatDateTime(time, 'local')).toBe('2026-10-08 09:05:07')
    expect(formatDateTime(time, 'utc')).toBe('2026-10-08 01:05:07')
    process.env.TZ = 'America/New_York'
    expect(formatDateTime(time, 'local')).toBe('2026-10-07 21:05:07')
    expect(formatIso(time, 'local')).toBe('2026-10-07T21:05:07-04:00')
  })

  it('夏令时切换日：纽约 2026-03-08 07:00Z 直接从 01:59 跳到 03:00；2026-11-01 01:xx 出现两次', () => {
    const clock = (text: string) => formatTime(utc(text), false, 'America/New_York')
    expect([clock('2026-03-08T06:59'), clock('2026-03-08T07:00')]).toEqual(['01:59:00', '03:00:00'])
    expect([clock('2026-11-01T05:30'), clock('2026-11-01T06:30')]).toEqual(['01:30:00', '01:30:00'])
    expect(formatIso(utc('2026-03-08T06:59'), 'America/New_York')).toBe('2026-03-08T01:59:00-05:00')
    expect(formatIso(utc('2026-03-08T07:00'), 'America/New_York')).toBe('2026-03-08T03:00:00-04:00')
  })

  it('跨月、跨年按那个时区的日历', () => {
    expect(formatDate(utc('2026-02-28T20:00'), 'Asia/Shanghai')).toBe('2026-03-01')
    expect(formatDate(utc('2026-03-01T03:00'), 'America/New_York')).toBe('2026-02-28')
    expect(sameDay(utc('2026-10-08T15:00'), utc('2026-10-08T17:00'), 'utc')).toBe(true)
    expect(sameDay(utc('2026-10-08T15:00'), utc('2026-10-08T17:00'), 'Asia/Shanghai')).toBe(false)
  })

  it('ISO 8601：UTC 写 Z，其余写那一刻的偏移（半点偏移、可带毫秒）', () => {
    expect(formatIso(time, 'utc')).toBe('2026-10-08T01:05:07Z')
    expect(formatIso(time, 'utc', true)).toBe('2026-10-08T01:05:07.042Z')
    expect(formatIso(time, 'Asia/Shanghai')).toBe('2026-10-08T09:05:07+08:00')
    expect(formatIso(time, 'Asia/Kolkata')).toBe('2026-10-08T06:35:07+05:30')
  })
})

describe('formatIso 解析回来是同一个时刻', () => {
  it('各时区、冬夏令、零点前后：Date.parse 读回原来的毫秒，墙上时间与偏移跟 Intl 一致', () => {
    const times = [Date.UTC(2026, 0, 15, 12, 30, 45), Date.UTC(2026, 6, 15, 12, 30, 45), 0, -86_400_000]
    for (const zone of ['utc', 'Asia/Shanghai', 'America/New_York', 'Asia/Kolkata', 'Australia/Sydney'])
      for (const time of times) expect(Date.parse(formatIso(time, zone))).toBe(time)
    expect(formatIso(Date.UTC(2026, 0, 15, 12, 30, 45), 'America/New_York')).toBe('2026-01-15T07:30:45-05:00')
    expect(formatIso(Date.UTC(2026, 6, 15, 12, 30, 45), 'America/New_York')).toBe('2026-07-15T08:30:45-04:00')
  })
})

describe('给 Agent 读回的时刻：毫秒时间戳加时区名', () => {
  it('IANA 与 UTC 原样带名字；local 换成这台电脑的 IANA 名', () => {
    expect(agentTime(1_700_000_000_000, 'Asia/Shanghai')).toEqual({ time: 1_700_000_000_000, zone: 'Asia/Shanghai' })
    expect(agentTime(1, 'utc')).toEqual({ time: 1, zone: 'utc' })
    expect(agentTime(1, 'local').zone).toBe(new Intl.DateTimeFormat().resolvedOptions().timeZone)
  })
})

describe('显示时区的值', () => {
  it('存档里的值：认得的留下，别名归一，不认得的回默认（本地）', () => {
    expect(decodeDisplayZone('Asia/Shanghai')).toBe('Asia/Shanghai')
    expect(decodeDisplayZone('utc')).toBe('utc')
    expect(decodeDisplayZone('Etc/UTC')).toBe('utc')
    expect(decodeDisplayZone('asia/shanghai')).toBe('Asia/Shanghai')
    expect(decodeDisplayZone('Mars/Olympus')).toBe('local')
    expect(decodeDisplayZone(undefined)).toBe('local')
    expect(decodeDisplayZone(8)).toBe('local')
  })

  it('图表的时区：跟随全局、交易所、UTC、本地；交易所不认识时退回全局', () => {
    expect(chartZone('global', 'Asia/Shanghai', 'America/New_York')).toBe('Asia/Shanghai')
    expect(chartZone('exchange', 'Asia/Shanghai', 'America/New_York')).toBe('America/New_York')
    expect(chartZone('exchange', 'Asia/Shanghai', null)).toBe('Asia/Shanghai')
    expect(chartZone('utc', 'Asia/Shanghai', 'America/New_York')).toBe('utc')
    expect(chartZone('local', 'utc', null)).toBe('local')
    // 旧存档与不认识的值
    expect(chartZone(undefined, 'utc', null)).toBe('utc')
    expect(chartZone('whatever', 'utc', null)).toBe('utc')
  })

  it('带交易所时区的数据集（A 股）：全局还是默认的本地就按交易所写，用户明确选了的听用户的；没有交易所时区的跟全局', () => {
    expect(datasetZone('local', 'Asia/Shanghai')).toBe('Asia/Shanghai')
    expect(datasetZone('utc', 'Asia/Shanghai')).toBe('utc')
    expect(datasetZone('America/New_York', 'Asia/Shanghai')).toBe('America/New_York')
    expect(datasetZone('local', null)).toBe('local')
    expect(datasetZone('utc', null)).toBe('utc')
  })

  it('标签：短名放读数旁，全名带偏移（夏令时按那一刻）', () => {
    expect(zoneShort('local')).toBe('本地')
    expect(zoneShort('utc')).toBe('UTC')
    expect(zoneShort('Asia/Shanghai')).toBe('Asia/Shanghai')
    expect(zoneLabel('utc')).toBe('UTC')
    expect(zoneLabel('Asia/Shanghai')).toBe('Asia/Shanghai（UTC+8）')
    expect(zoneLabel('America/New_York', utc('2026-07-01T00:00'))).toBe('America/New_York（UTC-4）')
    expect(zoneLabel('America/New_York', utc('2026-12-01T00:00'))).toBe('America/New_York（UTC-5）')
    expect(zoneLabel('local')).toMatch(/^本地（.+，UTC.*）$/)
  })
})

describe('切到英文后时区与时刻写英文（#1536）', () => {
  afterEach(async () => {
    await activateLocale('zh-CN')
  })

  it('时区短名、标签与月日时刻走界面语言，中文不变', async () => {
    await activateLocale('en')
    expect(zoneShort('local')).toBe('Local')
    expect(zoneLabel('local')).toMatch(/^Local \(.+, UTC.*\)$/)
    expect(formatDayMinute(utc('2026-10-08T08:00'), 'utc')).toBe('Oct 8, 08:00')
    await activateLocale('zh-CN')
    expect(zoneShort('local')).toBe('本地')
    expect(formatDayMinute(utc('2026-10-08T08:00'), 'utc')).toBe('10月8日 08:00')
  })
})
