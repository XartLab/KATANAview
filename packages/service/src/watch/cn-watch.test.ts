// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createManualClock } from '../dev/manual-clock.ts'
import { simAdapter } from '../dev/sim-source.ts'
import { createInboxStore, type InboxStore } from '../inbox/store.ts'
import { createScope } from '../sources.ts'
import {
  CN_WATCH_CHANGE_TYPES,
  describeDecision,
  createCnWatchService,
  CN_WATCH_SOURCE,
  type CnWatchService,
} from './cn-watch.ts'

// A 股异动事件源在服务这一层的版本（#2236 验收第一条）：模拟 A 股（dev/sim-source.ts，cn.changes 写死一天的异动，605990 在
// 10:15 封涨停、10:30 打开、10:45 封回）+ 手动钟，一段一段拨时间；没有任何前端。

/** 2026-10-22（周四，交易日）北京时间的一刻。 */
const at = (clock: string) => Date.parse(`2026-10-22T${clock}+08:00`)

type Rig = { clock: ReturnType<typeof createManualClock>; inbox: InboxStore; watch: CnWatchService }
const open: CnWatchService[] = []
afterEach(() => {
  for (const watch of open.splice(0)) watch.close()
})

async function rig(start: string, patch: Partial<Parameters<typeof createCnWatchService>[0]> = {}): Promise<Rig> {
  const clock = createManualClock(at(start))
  const scope = createScope([simAdapter()], clock)
  const inbox = createInboxStore()
  const watch = createCnWatchService({ scope, inbox, ...patch })
  open.push(watch)
  await watch.settled()
  return { clock, inbox, watch }
}

const entries = (inbox: InboxStore) => inbox.read({ source: CN_WATCH_SOURCE }).entries

async function advance(rig: Rig, clock: string) {
  rig.clock.set(at(clock))
  await rig.watch.settled()
}

describe('A 股异动事件源', () => {
  it('涨停 → 炸板 → 回封：拨时钟一段一段喂，收件箱依次出现三条，每条带渠道与原因', async () => {
    const r = await rig('10:00')
    // 开头那一轮是基线：10:00 之前已有的异动（竞价、拉升、大单）只记下，不进收件箱。
    expect(entries(r.inbox)).toEqual([])

    await advance(r, '10:16')
    await advance(r, '10:31')
    await advance(r, '10:46')

    const found = [...entries(r.inbox)].reverse()
    expect(found.map((entry) => entry.title)).toEqual(
      ['涨停：模拟 A 股', '炸板：模拟 A 股', '回封：模拟 A 股'].map((title) =>
        expect.stringContaining(title.slice(0, 3)),
      ),
    )
    for (const entry of found) {
      expect(entry.source).toBe(CN_WATCH_SOURCE)
      // 渠道与原因：这一版 A 股没有持仓，请知悉级的事件算下来是角标，原因是与持仓无关。
      expect(entry.body).toContain('- 推送：角标，不推送（与持仓无关）')
    }
    expect(found.map((entry) => entry.ts)).toEqual([at('10:15'), at('10:30'), at('10:45')])
    // 结构化要点（#2847）：事件码、品种引用、涨跌幅，看板的「监控通知」格按它画，不拆正文。
    expect(found.map((entry) => entry.facts?.kind)).toEqual(['cn.limit_up', 'cn.limit_broken', 'cn.resealed'])
    expect(found.map((entry) => entry.facts?.subject)).toEqual(['605990.XSHG', '605990.XSHG', '605990.XSHG'])
    expect(found.map((entry) => entry.facts?.changePercent)).toEqual([10, 8.7, 10])
    expect(found[0]?.facts?.name).toBe(found[0]?.title?.replace('涨停：', ''))
    const firedLast = Object.values(r.watch.view().status)
      .map((item) => item.last)
      .filter((item) => item !== null)
    expect(firedLast.length).toBeGreaterThan(0)
    expect(firedLast.every((item) => item.symbol === '605990.XSHG')).toBe(true)
  })

  it('一次拨过整段：三条一起进，按发生的先后；再拨一次不重复', async () => {
    const r = await rig('10:00')
    await advance(r, '10:50')
    expect(entries(r.inbox)).toHaveLength(3)
    await advance(r, '10:55')
    expect(entries(r.inbox)).toHaveLength(3)
  })

  it('开着的时候已经过去的异动不补发：服务在 10:50 才起来，只有之后的算新事', async () => {
    const r = await rig('10:50')
    expect(entries(r.inbox)).toEqual([])
    await advance(r, '11:10')
    expect(entries(r.inbox)).toEqual([])
  })

  it('用户正在下单、敞口有关联的事件：渠道由 decide 定（打断时写明这一版没推手机）', () => {
    expect(describeDecision('interrupt', 'best')).toContain('还没接手机推送')
    expect(describeDecision('badge', 'unrelated')).toBe('角标，不推送（与持仓无关）')
    expect(describeDecision('log', 'budget')).toBe('只记录，不推送（这一小时打断已多）')
    expect(describeDecision('digest', 'best')).toBe('汇总，不推送（综合下来不值得打断）')
  })

  it('接口取不到不抛：没连 A 股数据源时一直空转，不写收件箱', async () => {
    const clock = createManualClock(at('10:00'))
    const scope = createScope([], clock)
    const inbox = createInboxStore()
    const watch = createCnWatchService({ scope, inbox })
    open.push(watch)
    clock.set(at('10:50'))
    await watch.settled()
    expect(entries(inbox)).toEqual([])
  })

  // 审阅（PR #2247）：只取要用的类型；盘外（非交易日、午休、收盘后）不取。
  describe('取数的范围', () => {
    /** 记下每次 query 的数据集与参数的 scope（包一层模拟 A 股的）。 */
    function spyScope(start: number) {
      const clock = createManualClock(start)
      const base = createScope([simAdapter()], clock)
      const calls: { dataset: string; params: Record<string, unknown> }[] = []
      const scope: typeof base = {
        ...base,
        resolve(id, resolveClock) {
          const source = base.resolve(id, resolveClock)
          if (!source?.query) return source
          const query = source.query.bind(source)
          return {
            ...source,
            query: (dataset, params, signal) => {
              calls.push({ dataset, params })
              return query(dataset, params, signal)
            },
          }
        },
      }
      return { clock, scope, calls }
    }

    it('cn.changes 只要内置与规则用得到的七类（封 / 开涨停、封 / 开跌停、火箭发射、高台跳水、加速下跌）；cn.boards 取概念与行业两张', async () => {
      const { clock, scope, calls } = spyScope(at('10:00'))
      const watch = createCnWatchService({ scope, inbox: createInboxStore() })
      open.push(watch)
      clock.set(at('10:01'))
      await watch.settled()
      const changes = calls.filter((call) => call.dataset === 'cn.changes')
      expect(changes.length).toBeGreaterThan(0)
      for (const call of changes) expect(call.params).toEqual({ types: [...CN_WATCH_CHANGE_TYPES] })
      expect(CN_WATCH_CHANGE_TYPES).toEqual([
        'limit_up_seal',
        'limit_up_open',
        'limit_down_seal',
        'limit_down_open',
        'rocket_launch',
        'high_dive',
        'accelerate_down',
      ])
      const boards = calls.filter((call) => call.dataset === 'cn.boards').map((call) => String(call.params.type))
      expect(new Set(boards)).toEqual(new Set(['concept', 'industry']))
    })

    it('盘外不取：周六白天、周日、周五午休、收盘后过了两个轮询间隔，一次 query 也没有；开盘后才取', async () => {
      const { clock, scope, calls } = spyScope(Date.parse('2026-10-24T10:00:00+08:00'))
      const watch = createCnWatchService({ scope, inbox: createInboxStore() })
      open.push(watch)
      const quiet = async (iso: string) => {
        clock.set(Date.parse(`${iso}+08:00`))
        await watch.settled()
        expect(calls, iso).toEqual([])
      }
      await quiet('2026-10-24T10:30:00') // 周六
      await quiet('2026-10-25T10:30:00') // 周日
      await quiet('2026-10-23T08:00:00') // 周五开盘前
      await quiet('2026-10-23T12:00:00') // 周五午休
      await quiet('2026-10-23T15:01:00') // 周五收盘后
      clock.set(Date.parse('2026-10-23T10:00:00+08:00'))
      await watch.settled()
      expect(calls.length).toBeGreaterThan(0)
    })
  })
})
