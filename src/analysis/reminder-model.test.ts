// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  coverageOf,
  filterReminders,
  groupReminders,
  isMine,
  isRisk,
  reminderParams,
  remindersOf,
  type ReminderGroup,
} from './reminder-model'

const at = (clock: string) => Date.parse(`2026-12-21T${clock}:00+08:00`)
const row = (id: string, type: string, symbol: string, name: string, title: string, clock = '18:00') => ({
  id,
  type,
  symbol,
  name,
  title,
  time: at(clock),
  url: `http://static.cninfo.com.cn/${id}.PDF`,
})
// 真实公告（2026-12-21、12-22 读自巨潮资讯）。
const ROWS = [
  row('1', 'regulatory', '688016.XSHG', '心脉医疗', '立信会计师事务所(特殊普通合伙)关于监管问询函的回复', '20:00'),
  row('2', 'regulatory', '688016.XSHG', '心脉医疗', '关于监管问询函的回复公告', '20:00'),
  row('3', 'regulatory', '688016.XSHG', '心脉医疗', '北京市嘉源律师事务所的专项核查意见', '20:00'),
  row('4', 'regulatory', '000659.XSHE', '珠海中富', '华创证券有限责任公司关于问询函回复之核查意见', '19:00'),
  row('5', 'delisting', '000656.XSHE', '金科股份', '可能因股价低于面值被终止上市的第十次风险提示公告', '16:00'),
  row('6', 'increase', '000635.XSHE', '英 力 特', '关于控股股东增持公司股份计划的公告', '21:00'),
  row('7', 'other', '600000.XSHG', '浦发银行', '董事会决议公告'),
  row('8', 'abnormal', '900948', '伊泰Ｂ股', '股票交易异常波动公告', '17:00'),
]
const items = remindersOf(ROWS, { watchlist: ['000635.XSHE'], holdings: ['000656.XSHE'] })
const params = reminderParams(undefined)
const ids = (list: readonly { id: string }[]) => list.map((item) => item.id).join('')
const shape = (groups: ReminderGroup[]) =>
  groups.map(
    (group) => `${group.kind === 'type' ? group.type : group.kind === 'day' ? group.day : 'mine'}:${ids(group.items)}`,
  )

describe('今日重要提醒的界面整形', () => {
  it('不归类的不进；中介的配套文件收进公司自己的那一条，公司没有自己的公告就单列', () => {
    expect(ids(items)).toBe('24568')
    expect(items[0]!.extra).toEqual([ROWS[0]!.title, ROWS[2]!.title])
    expect(items[1]).toMatchObject({ id: '4', extra: [] })
  })

  it('标出自选与持仓、要当心的；认不出交易所的代码不能联动', () => {
    expect(ids(items.filter(isMine))).toBe('56')
    expect(items.find((item) => item.id === '5')).toMatchObject({ held: true, watched: false })
    expect(ids(items.filter(isRisk))).toBe('245')
    expect(items.find((item) => item.id === '8')).toMatchObject({ symbol: null, code: '900948' })
  })

  it('搜代码、简称（带空格的也行）、标题与收起来的配套文件；全半角、大小写不分；几个词都要对上', () => {
    const find = (q: string) => ids(filterReminders(items, { ...params, q }))
    expect(find('688016')).toBe('2')
    expect(find('英力特')).toBe('6')
    expect(find('伊泰b')).toBe('8')
    expect(find('嘉源')).toBe('2')
    expect(find('问询函 珠海')).toBe('4')
    expect(find('没有的')).toBe('')
  })

  it('按类别与自己的票筛，两样一起是「且」', () => {
    expect(ids(filterReminders(items, { ...params, types: ['regulatory', 'abnormal'] }))).toBe('248')
    expect(ids(filterReminders(items, { ...params, mineOnly: true }))).toBe('56')
    expect(ids(filterReminders(items, { ...params, mineOnly: true, types: ['increase'] }))).toBe('6')
  })

  it('按类别分组：自己的票置顶、要当心的在前、不重复出现，类别照要紧的次序；早的在前时组里反过来', () => {
    const day = () => ''
    expect(shape(groupReminders(items, { grouped: true, order: 'desc' }, day))).toEqual([
      'mine:56',
      'regulatory:24',
      'abnormal:8',
    ])
    expect(shape(groupReminders(items, { grouped: true, order: 'asc' }, day))).toEqual([
      'mine:56',
      'regulatory:42',
      'abnormal:8',
    ])
  })

  it('不分类：按天分，天的次序跟着时间次序', () => {
    const dayOf = (time: number) => (time >= at('19:00') ? '22' : '21')
    expect(shape(groupReminders(items, { grouped: false, order: 'desc' }, dayOf))).toEqual(['22:624', '21:85'])
    expect(shape(groupReminders(items, { grouped: false, order: 'asc' }, dayOf))).toEqual(['21:58', '22:426'])
  })

  it('面板参数：存的是别的写法时用默认（按类别分组、新的在前）', () => {
    expect(params).toEqual({ types: [], mineOnly: false, q: '', order: 'desc', grouped: true })
    expect(reminderParams({ types: ['suspend', 'x'], order: 'asc', grouped: false, q: 1 })).toEqual({
      types: ['suspend'],
      mineOnly: false,
      q: '',
      order: 'asc',
      grouped: false,
    })
  })

  it('表头的覆盖范围按契约校验，对不上当没有', () => {
    const coverage = { from: 1, to: 3, reached: 2, complete: false, scanned: 9 }
    expect(coverageOf({ coverage, availableAt: 3 })).toEqual({ coverage, readAt: 3, paging: false })
    expect(coverageOf({ coverage: { from: 1 } })).toEqual({ coverage: null, readAt: null, paging: false })
    expect(coverageOf({ coverage, source: { incomplete: 'Still paging; checked back to…' } }).paging).toBe(true)
  })
})
