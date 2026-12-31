// SPDX-License-Identifier: AGPL-3.0-only
import {
  checkSetParams,
  type EngineException,
  type EngineInstance,
  type EnginePosition,
  type EngineSnapshot,
  type EngineView,
} from '@katanaview/market/wire/engine'
import { I18nProvider } from '@lingui/react'
import { renderToString } from 'react-dom/server'
import type { ReactNode } from 'react'
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import type { EngineStore } from '../../connections/service/engine'
import { activateLocale, i18n } from '../../i18n/i18n'
import { AttentionList } from './AttentionList'
import {
  attentionItems,
  bySeverity,
  claimsFor,
  claimView,
  engineCurrent,
  heldPositions,
  type ClaimView,
} from './attention-model'
import { ClaimConfirm } from './ClaimConfirm'
import { InstancesView } from './InstancesView'
import { instanceRows, versionLabel } from './run-center-model'

// 对话框走 portal，服务端渲染画不出来：就地画它的标题、正文和底栏。
vi.mock('../../ui/ConsoleDialog', () => ({
  ConsoleDialog: (props: { title: string; children: ReactNode; footer?: ReactNode }) => (
    <div role="dialog">
      {props.title}
      {props.children}
      {props.footer}
    </div>
  ),
}))

// 运行中心的「要处理」与实例行的持仓：只摆引擎给的事实，不相加、不把过期的当现状。

beforeAll(() => activateLocale('zh-CN'))

const instance = (patch: Partial<EngineInstance>): EngineInstance => ({
  id: 'trend-btc',
  catalogId: 'trend_donchian',
  catalogVersion: '1.0.0',
  account: 'OKX-001',
  symbols: ['BTC-USDT-SWAP.OKX'],
  params: {},
  state: 'running',
  fillsToday: null,
  pnlToday: null,
  ...patch,
})

const position = (strategyId: string, instrumentId: string, unrealizedPnl: string): EnginePosition => ({
  instrumentId,
  strategyId,
  positionSide: 'LONG',
  quantity: '3',
  avgPxOpen: '100',
  realizedPnl: '0',
  unrealizedPnl,
  tsOpened: null,
})

const snapshot = (patch: Partial<EngineSnapshot> = {}): EngineSnapshot => ({
  engine: { node: 'n', exec: 'sandbox', venue: 'OKX', state: 'running', halted: null, ts: Date.now() },
  account: { accountId: 'OKX-001', balances: [] },
  strategies: [],
  catalog: [],
  instances: [instance({})],
  instruments: [],
  orders: [],
  fills: [],
  fillsTotal: null,
  fillsTruncated: false,
  positions: [],
  interventions: null,
  ...patch,
})

const plan = (strategyId: string, errors: string[]): EngineSnapshot['strategies'][number] => ({
  strategyId,
  canOpen: true,
  catalogId: null,
  catalogVersion: null,
  planId: null,
  instrumentId: 'BTC-USDT-SWAP.OKX',
  side: 'flat',
  state: 'armed',
  done: false,
  entryPrice: null,
  stopPrice: null,
  extreme: null,
  errors,
})

const reject = (at: number, reason: string) => ({
  at,
  instance: 'trend-btc',
  account: 'OKX-001',
  clientOrderId: `o-${at}`,
  instrumentId: 'BTC-USDT-SWAP.OKX',
  side: 'BUY' as const,
  quantity: '1',
  check: 'max_position' as const,
  reason,
})

const failedStop = (recordedAt: number) => ({
  recordedAt,
  action: 'instance.stop',
  source: 'panel',
  reason: '收盘前清掉',
  outcome: 'failed',
})

describe('要处理', () => {
  it('没有事是空的', () => {
    expect(attentionItems(snapshot(), {}, [])).toEqual([])
  })

  it('出错状态和引擎给的原因属于同一台机器人的同一条告警', () => {
    const items = attentionItems(
      snapshot({ instances: [instance({ id: 'paused-sim', state: 'error', note: '模拟策略数据中断' })] }),
      {},
      [],
    )
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      key: 'state:paused-sim',
      instanceId: 'paused-sim',
      full: true,
      text: 'paused-sim 出错了：模拟策略数据中断',
    })
  })

  it('停机、实例出错与回撤到线、计划报错、拒单、失败干预各成一行，能定位的带实例', () => {
    const items = attentionItems(
      snapshot({
        engine: { ...snapshot().engine, halted: '停止记号在' },
        instances: [
          instance({}),
          instance({ id: 'a', state: 'error' }),
          instance({
            id: 'b',
            state: 'paused',
            drawdown: { stop: '30', currency: 'USDT', peakPnl: '0', pnl: '-40', tripped: true, reason: null },
          }),
        ],
        strategies: [plan('trend-btc', ['旧的', '下单价不合精度']), plan('manual', ['没有行情'])],
        interventions: [failedStop(1), failedStop(2), { ...failedStop(3), outcome: 'succeeded' }],
      }),
      {},
      [reject(20, '超过最大仓位'), reject(10, '更早的')],
    )
    expect(items.map((item) => [item.text, item.instanceId])).toEqual([
      ['引擎停住了：停止记号在', null],
      ['a 出错了', 'a'],
      ['b 回撤到线，只许减仓', 'b'],
      ['trend-btc 的计划报错 2 条：下单价不合精度', 'trend-btc'],
      ['manual 的计划报错 1 条：没有行情', null],
      ['trend-btc 有 2 笔下单被网关拒，最近拦在最大仓位：超过最大仓位', 'trend-btc'],
      ['面板发的「停止实例」失败 2 次，见干预记录', null],
    ])
    expect(items.at(-1)!.at).toBe(2)
  })
})

describe('启动时要求的限额没落实', () => {
  const state = { limitsMissing: [{ field: 'maxNotional', required: '500', actual: '900' }] } as never
  const texts = (patch: Partial<EngineInstance>) =>
    attentionItems(snapshot({ instances: [instance({ id: 'a', ...patch })] }), { a: state }, []).map(
      (item) => item.text,
    )
  it('还在跑、状态不明的进提醒，写差哪项；停住了的不进', () => {
    const text = 'a 限额没落实，还没停下：单笔名义上限是 900，比要求的 500 松'
    expect(texts({})).toEqual([text])
    expect(texts({ state: 'unknown' })).toContain(text)
    expect(texts({ state: 'paused' })).toEqual([])
  })
})

describe('引擎给实例的说明', () => {
  it('原样列进要处理；没有这一项就不列', () => {
    const note = '停止已发，2 张入场单 30 秒没撤干净'
    const rows = (item: EngineInstance) => attentionItems(snapshot({ instances: [item] }), {}, [])
    expect(rows(instance({ id: 'a', note })).map((row) => row.text)).toEqual([`a：${note}`])
    expect(rows(instance({ id: 'a' }))).toEqual([])
  })
})

describe('策略版本', () => {
  it('有日期写日期加指纹前 7 位，没有照原样', () => {
    expect(versionLabel('0123456789ab', '2026-12-25')).toBe('2026-12-25 · 0123456')
    expect(versionLabel('1.0.0')).toBe('1.0.0')
  })
})

describe('旧版代码的实例', () => {
  const entry = {
    id: 'trend',
    name: '趋势',
    version: 'bbbbbbbbbbbb',
    status: 'paper',
    markets: [],
    summary: '',
    sources: [],
    params: {},
    paramsSchema: { type: 'object' as const, properties: {} },
    path: '',
  }
  const old = instance({ id: 'a', catalogId: 'trend', catalogVersion: 'aaaaaaaaaaaa', state: 'paused' })
  const snap = snapshot({ instances: [old], catalog: [entry] })

  it('名字照取，参数 schema 不套，并标成旧版', () => {
    expect(instanceRows(snap)[0]).toMatchObject({ name: '趋势', schema: null, outdated: true })
    expect(instanceRows(snapshot({ instances: [old] }))[0]).toMatchObject({ name: 'trend', outdated: false })
  })

  it('服务拒绝改参数时给出旧版这个原因', () => {
    expect(checkSetParams(snap, 'a', {})).toMatchObject({ ok: false, error: 'old_code' })
  })
})

describe('回撤闸进要处理', () => {
  it('警戒和停止进列表，正常和判不出不进', () => {
    const rows = (status: 'ok' | 'warn' | 'stopped' | 'unknown') => {
      const base = snapshot()
      const drawdownGate = {
        warnPct: '5',
        stopPct: '10',
        missing: [],
        status,
        drawdownPct: '12.00',
        peakEquity: null,
        equity: null,
        currency: null,
        at: 1,
      }
      return attentionItems({ ...base, engine: { ...base.engine, drawdownGate } }, {}, []).map((row) => row.text)
    }
    expect(rows('stopped')).toEqual(['账户回撤到停止线，已停止加仓；减仓和止损照常（当前回撤 12.00%）'])
    expect(rows('warn')).toEqual(['账户回撤到警戒线（当前回撤 12.00%）'])
    expect(rows('ok')).toEqual([])
    expect(rows('unknown')).toEqual([])
  })
})

describe('实例的持仓', () => {
  it('按实例取；同品种多条持仓时浮盈标成品种合计', () => {
    const held = heldPositions(
      snapshot({
        positions: [
          position('trend-btc', 'BTC-USDT-SWAP.OKX', '7'),
          position('other', 'BTC-USDT-SWAP.OKX', '7'),
          position('trend-btc', 'ETH-USDT-SWAP.OKX', '2'),
        ],
      }),
      'trend-btc',
    )
    expect(held.map((row) => [row.position.instrumentId, row.sharedInstrument])).toEqual([
      ['BTC-USDT-SWAP.OKX', true],
      ['ETH-USDT-SWAP.OKX', false],
    ])
  })
})

const fakeStore = (shot: EngineSnapshot, receivedAt: number, claimCall?: EngineStore['claim']) => {
  const view: EngineView = { link: 'connected', url: 'ws://x', snapshot: shot, records: {}, receivedAt }
  const state = { view }
  const retry = vi.fn()
  return {
    subscribe: () => () => {},
    get: () => state,
    claim: claimCall,
    retry,
    /** 换一帧。 */
    push(next: EngineSnapshot, at = Date.now()) {
      state.view = { ...view, snapshot: next, receivedAt: at }
    },
  } as unknown as EngineStore & { retry: typeof retry; push(next: EngineSnapshot, at?: number): void }
}

const render = (shot: EngineSnapshot, receivedAt: number, store = fakeStore(shot, receivedAt)) => {
  const now = Date.now()
  return renderToString(
    <I18nProvider i18n={i18n}>
      <AttentionList snapshot={shot} store={store} current={engineCurrent(store.get(), now)} onSelect={() => {}} />
      <InstancesView
        snapshot={shot}
        store={store}
        locked={false}
        records={{}}
        rejects={[]}
        now={now}
        selected={null}
        onSelect={() => {}}
        linkId={null}
      />
    </I18nProvider>,
  ).replaceAll('<!-- -->', '')
}

describe('实例列表上的要处理与持仓', () => {
  it('仓位记在 EXTERNAL 名下时不写空仓', () => {
    const html = render(snapshot({ positions: [position('EXTERNAL', 'BTC-USDT-SWAP.OKX', '7')] }), Date.now())
    expect(html).toContain('有仓位，没记在本实例名下')
    expect(html).not.toContain('空仓')
    const other = render(snapshot({ positions: [position('EXTERNAL', 'ETH-USDT-SWAP.OKX', '7')] }), Date.now())
    expect(other).toContain('空仓')
  })

  const broken = snapshot({ instances: [instance({ state: 'error' })] })

  it('有事才画，带查看按钮；行里没有持仓写空仓，今日盈亏写口径', () => {
    const html = render(broken, Date.now())
    expect(html).toContain('要处理 · 1 件')
    expect(html).toContain('>查看<')
    expect(html).toContain('空仓')
    expect(html).toContain('今天成交，不含隔夜仓')
    expect(render(snapshot(), Date.now())).not.toContain('kc-attention')
  })

  it('快照过期不列旧事实，持仓标过期前', () => {
    const html = render(broken, 0)
    expect(html).not.toContain('要处理 · ')
    expect(html).toContain('快照过期，现在有没有要处理的事不知道')
    expect(html).toContain('过期前的持仓')
  })
})

describe('停止没做完的说明（引擎的 note）', () => {
  const NOTE = '撤开仓单超时，仍按停开仓跑着'
  const stopping = snapshot({ instances: [instance({ state: 'entries_stopped', note: NOTE })] })

  it('进要处理，原样带引擎的话；没有就不进', () => {
    expect(attentionItems(stopping, {}, []).map((item) => [item.text, item.instanceId])).toEqual([
      [`${instance({}).id}：${NOTE}`, instance({}).id],
    ])
    expect(attentionItems(snapshot({ instances: [instance({})] }), {}, [])).toEqual([])
  })

  it('这一行整段显示，不按三行折叠', () => {
    expect(render(stopping, Date.now())).toContain('kc-attention-text is-full')
  })

  it('实例行上也看得到', () => {
    expect(render(stopping, Date.now()).split(NOTE).length - 1).toBeGreaterThanOrEqual(2)
  })
})

describe('要处理太多时只收网关拒单', () => {
  const rejected = (id: string) => ({ ...reject(Date.now(), `原因-${id}`), instance: id })
  // 只看「要处理」那一块：实例行上也写同样的话。
  const text = (shot: EngineSnapshot, ids: string[]) => {
    const store = fakeStore(shot, Date.now())
    store.get().view!.orderRejects = ids.map(rejected)
    const html = render(shot, Date.now(), store)
    return /<section class="kc-attention".*?<\/section>/s.exec(html)![0].replaceAll(/<[^>]+>/g, '')
  }

  it('拒单收成一行', () => {
    const html = text(snapshot(), ['a', 'b', 'c', 'd'])
    expect(html).toContain('要处理 · 4 件')
    expect(html).toContain('还有 2 项')
    expect(html).not.toContain('原因-c')
  })

  it('引擎说明、计划报错、实例出错、干预失败不用展开就看得到，排在拒单前面', () => {
    const shot = snapshot({
      instances: [instance({ id: 'n', note: '撤单超时没停成' }), instance({ id: 'x', state: 'error' })],
      strategies: [plan('p', ['平仓超时没平完'])],
      interventions: [failedStop(Date.now())],
    })
    const html = text(shot, ['a', 'b', 'c'])
    for (const urgent of ['撤单超时没停成', 'x 出错了', '平仓超时没平完', '失败 1 次'])
      expect(html.indexOf(urgent)).toBeGreaterThan(-1)
    expect(html.indexOf('失败 1 次')).toBeLessThan(html.indexOf('还有 3 项'))
    expect(html).not.toContain('原因-a')
  })

  it('没挂场上止损逐品种列出、不收起；空数组和旧引擎不写', () => {
    const noStop = ['BTC-USDT-SWAP.OKX', 'ETH-USDT-SWAP.OKX', 'SOL-USDT-SWAP.OKX'].map((instrumentId) => ({
      instrumentId,
      reason: '原因甲',
      byDesign: false,
    }))
    const html = text(snapshot({ instances: [instance({ id: 'n', noStop })] }), ['a', 'b'])
    for (const { instrumentId } of noStop) expect(html).toContain(`n：${instrumentId}：没挂场上保护止损，原因甲`)
    expect(html).toContain('还有 2 项')
    for (const quiet of [instance({ noStop: [] }), instance({})])
      expect(attentionItems(snapshot({ instances: [quiet] }), {}, [])).toEqual([])
  })

  it('本来就不设的止损可以收起，排在要紧的后面', () => {
    const noStop = ['BTC-USDT-SWAP.OKX', 'ETH-USDT-SWAP.OKX', 'SOL-USDT-SWAP.OKX'].map((instrumentId) => ({
      instrumentId,
      reason: '原因甲',
      byDesign: true,
    }))
    const items = attentionItems(snapshot({ instances: [instance({ id: 'n', noStop })] }), {}, [])
    expect(bySeverity(items).severe).toEqual([])
    const html = text(
      snapshot({ instances: [instance({ id: 'n', noStop }), instance({ id: 'x', state: 'error' })] }),
      [],
    )
    expect(html.indexOf('x 出错了')).toBeLessThan(html.indexOf('本来就不设场上止损'))
    expect(html).toContain('还有 2 项')
  })

  it('未知类型不会被收起', () => {
    const items = ['reject:a', 'something-new:b', 'halted'].map((key) => ({
      key,
      text: key,
      at: null,
      instanceId: null,
    }))
    const { severe, info } = bySeverity(items)
    expect(severe.map((item) => item.key)).toEqual(['something-new:b', 'halted'])
    expect(info.map((item) => item.key)).toEqual(['reject:a'])
  })
})

describe('认不出来源的仓', () => {
  const unclaimed = [
    { instrumentId: 'BTC-USDT-SWAP.OKX', quantity: '-0.50', avgPrice: '45720.1' },
    { instrumentId: 'ETH-USDT-SWAP.OKX', quantity: '3', avgPrice: '2500' },
  ]
  const shot = snapshot({ instances: [instance({ unclaimed })] })

  it('每个实例一组，列全部条目和两个选择，不抢焦点；空数组和不带这个键不画', () => {
    const html = render(shot, Date.now())
    expect(html).toContain('要处理 · 1 件')
    expect(html).toContain('BTC-USDT-SWAP.OKX · 空 · 数量 0.50 张 · 均价 45720.1')
    expect(html).toContain('ETH-USDT-SWAP.OKX · 多 · 数量 3 张 · 均价 2500')
    expect(html).toContain('是策略的，接管')
    expect(html).toContain('是我自己的，别动')
    expect(html.toLowerCase()).not.toContain('autofocus')
    expect(render(snapshot({ instances: [instance({ unclaimed: [] })] }), Date.now())).not.toContain('kc-attention')
  })

  const sent = () => {
    const call = vi.fn<EngineStore['claim']>(async () => ({ ok: true }))
    const store = fakeStore(shot, Date.now(), call)
    const claims = claimsFor(store)
    claims.see('trend-btc', claimView(shot.instances[0]!))
    return { call, store, claims }
  }
  const withLegs = (legs: NonNullable<EngineInstance['unclaimed']>) =>
    snapshot({ instances: [instance({ unclaimed: legs })] })
  const positions = unclaimed.map(({ instrumentId, quantity }) => ({ instrumentId, quantity }))

  it('接管先开确认框，确认了才发，指令带用户看到的全部仓', async () => {
    const { call, store, claims } = sent()
    claims.confirm('trend-btc')
    const html = render(shot, Date.now(), store)
    expect(html).toContain('role="dialog"')
    expect(html).toContain('之后策略可能会平掉这些仓</p>')
    expect(html).toContain('确认接管')
    expect(html.toLowerCase()).not.toContain('autofocus')
    expect(call).not.toHaveBeenCalled()
    await claims.answer('adopt_position', 'trend-btc')
    expect(call.mock.calls).toEqual([['adopt_position', 'trend-btc', positions]])
    expect(render(shot, Date.now(), store)).not.toContain('role="dialog"')
  })

  it('别动一下就发', async () => {
    const { call, claims } = sent()
    await claims.answer('leave_position', 'trend-btc')
    expect(call.mock.calls).toEqual([['leave_position', 'trend-btc', positions]])
  })

  it.each([
    ['数量', withLegs([{ ...unclaimed[0], quantity: '-0.70' }, unclaimed[1]])],
    ['方向', withLegs([{ ...unclaimed[0], quantity: '0.50' }, unclaimed[1]])],
    ['品种', withLegs([{ ...unclaimed[0], instrumentId: 'SOL-USDT-SWAP.OKX' }, unclaimed[1]])],
    ['少一条', withLegs([unclaimed[0]])],
    ['账户', withLegs([{ ...unclaimed[0]!, account: 'OKX-002' }, unclaimed[1]!])],
    ['模拟盘或实盘', withLegs([{ ...unclaimed[0]!, live: false }, unclaimed[1]!])],
  ])('看过之后%s变了：不发，要认下新的才行', async (_, next) => {
    const { call, store, claims } = sent()
    claims.confirm('trend-btc')
    store.push(next)
    await claims.answer('adopt_position', 'trend-btc')
    await claims.answer('leave_position', 'trend-btc')
    expect(call).not.toHaveBeenCalled()
    const html = render(next, Date.now(), store)
    expect(html).toContain('仓位变了，没有发送。上面是现在的数量，看过再确认。')
    expect(html).toContain('看过新的数量了')
    expect(html).not.toContain('确认接管')
    claims.acknowledge('trend-btc', claimView(next.instances[0]!))
    expect(render(next, Date.now(), store)).toContain('确认接管')
    await claims.answer('adopt_position', 'trend-btc')
    expect(call).toHaveBeenCalledOnce()
  })

  it('均价变了、条目换了顺序：照发，发的是看过的那一份', async () => {
    const { call, store, claims } = sent()
    store.push(withLegs([unclaimed[1]!, { ...unclaimed[0]!, avgPrice: '45000' }]))
    await claims.answer('leave_position', 'trend-btc')
    expect(call.mock.calls).toEqual([['leave_position', 'trend-btc', positions]])
  })

  it('快照过期或仓没了：不发', async () => {
    const { call, store, claims } = sent()
    store.push(shot, 0)
    await claims.answer('leave_position', 'trend-btc')
    store.push(snapshot())
    await claims.answer('leave_position', 'trend-btc')
    expect(call).not.toHaveBeenCalled()
  })

  it('确认框：仓没了或快照过期时说明没发，不能确认', () => {
    const seen = claimView(shot.instances[0]!)
    const dialog = (latest: ClaimView | null, current: boolean) =>
      renderToString(
        <I18nProvider i18n={i18n}>
          <ClaimConfirm
            id="trend-btc"
            seen={seen}
            latest={latest}
            current={current}
            instruments={[]}
            onCancel={() => {}}
            onRenew={() => {}}
            onConfirm={() => {}}
          />
        </I18nProvider>,
      )
    expect(dialog(null, true)).toContain('这些仓已经不在待认领里')
    expect(dialog(null, true)).not.toContain('确认接管')
    expect(dialog(seen, false)).toContain('快照过期，核对不了仓位')
    expect(dialog(seen, false)).toMatch(/<button[^>]*disabled=""[^>]*>确认接管/)
  })

  it.each([
    [{ account: 'OKX-002', live: false }, 'OKX-002', '模拟盘'],
    [{ account: 'OKX-002', live: true }, 'OKX-002', '实盘'],
    // 旧引擎两项都不带：账户取实例的，按实盘说；执行端是模拟的也不改口。
    [{}, 'OKX-001', '实盘'],
  ])('逐条写账户和模拟盘/实盘 %o，不写账户 uid', (extra, account, label) => {
    const next = {
      ...withLegs([{ ...unclaimed[0]!, ...extra }]),
      account: { accountId: 'uid-998877', balances: [] },
    }
    const html = render(next, Date.now()).replaceAll('<!-- -->', '')
    expect(html).toContain(`账户 ${account} · <strong>${label}</strong>`)
    expect(html.slice(html.indexOf('kc-attention-claim'), html.indexOf('是我自己的'))).not.toContain('uid-998877')
  })

  const mismatch = '仓位已从 BTC-USDT-SWAP.OKX -0.50 变成 BTC-USDT-SWAP.OKX -0.7, 请重新确认'
  const refuse: EngineStore['claim'] = async () => ({ ok: false, message: mismatch })

  it('引擎不答应：原因原样写出、刷新一次，重新看过之前不能再答；快照过期也不藏原因', async () => {
    const call = vi.fn(refuse)
    const store = fakeStore(shot, Date.now(), call)
    const claims = claimsFor(store)
    claims.see('trend-btc', claimView(shot.instances[0]!))
    await claims.answer('leave_position', 'trend-btc')
    await claims.answer('leave_position', 'trend-btc')
    expect(call).toHaveBeenCalledOnce()
    expect(store.retry).toHaveBeenCalledOnce()
    for (const receivedAt of [0, Date.now()]) {
      store.push(shot, receivedAt)
      const html = render(shot, receivedAt, store)
      expect(html).toContain(`trend-btc 的认领没成功：${mismatch}`)
      expect(html.includes('是我自己的，别动')).toBe(receivedAt !== 0)
    }
    expect(render(shot, Date.now(), store)).toContain('看过新的数量了')
    expect(render(shot, Date.now(), store)).toMatch(/<button[^>]*disabled=""[^>]*>是我自己的，别动/)
    claims.acknowledge('trend-btc', claimView(shot.instances[0]!))
    await claims.answer('leave_position', 'trend-btc')
    expect(call).toHaveBeenCalledTimes(2)
  })

  it('数量归零被拒、仓从列表里没了：引擎的原话还摆着，看过才收', async () => {
    let store!: ReturnType<typeof fakeStore>
    store = fakeStore(shot, Date.now(), async () => {
      // 拒绝回来之前，新快照已经不带这些仓了。
      store.push(snapshot())
      claimsFor(store).prune([])
      return { ok: false, message: mismatch }
    })
    const claims = claimsFor(store)
    claims.see('trend-btc', claimView(shot.instances[0]!))
    await claims.answer('leave_position', 'trend-btc')
    claims.prune([])
    const html = render(snapshot(), Date.now(), store)
    expect(html).toContain('要处理 · 1 件')
    expect(html).toContain(mismatch)
    expect(html).toContain('知道了')
    claims.forget('trend-btc')
    expect(render(snapshot(), Date.now(), store)).not.toContain('kc-attention')
  })

  it.each(['stopped', 'error', 'risk_paused'] as const)(
    '引擎状态 %s 不接认领：说原因，不给按钮也不发',
    async (state) => {
      const next = snapshot({ instances: [instance({ unclaimed, state })] })
      const { call, store, claims } = sent()
      claims.confirm('trend-btc')
      store.push(next)
      await claims.answer('adopt_position', 'trend-btc')
      await claims.answer('leave_position', 'trend-btc')
      expect(call).not.toHaveBeenCalled()
      const html = render(next, Date.now(), store)
      expect(html).toContain('引擎现在不接认领')
      expect(html).not.toContain('是我自己的，别动')
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>确认接管/)
    },
  )

  it('服务的风控暂停在引擎那边是 paused：照样能认领', () => {
    expect(claimView(instance({ unclaimed, state: 'paused' })).claimable).toBe(true)
  })

  it('引擎答应了也不当处理完：下一帧还带着就还列着', async () => {
    const { store, claims } = sent()
    await claims.answer('adopt_position', 'trend-btc')
    const html = render(shot, Date.now(), store)
    expect(html).toContain('是策略的，接管')
    expect(html).not.toContain('认领没成功')
    expect(store.retry).not.toHaveBeenCalled()
  })
})

describe('要处理里的例外单', () => {
  const ticket = (patch: Partial<EngineException>): EngineException => ({
    id: 'ex-1',
    kind: 'fill_throttle',
    market: 'OKX',
    strategy_id: null,
    account: null,
    why: '超频成交',
    since: 1,
    action: 'confirm',
    todo: '确认超频成交已经停了',
    releases: '放开这个市场的加仓单',
    missing: null,
    releasable: true,
    token: 'k1',
    drawdown_pct: null,
    stop_pct: null,
    next_stop_pct: null,
    ...patch,
  })
  const html = (rows: EngineException[], locked = false) => {
    const shot = snapshot()
    const store = { subscribe: () => () => {}, get: () => ({ view: null }) } as unknown as EngineStore
    return renderToString(
      <I18nProvider i18n={i18n}>
        <AttentionList
          snapshot={{ ...shot, engine: { ...shot.engine, exceptions: rows } }}
          store={store}
          current
          locked={locked}
          onSelect={() => {}}
        />
      </I18nProvider>,
    ).replaceAll('<!-- -->', '')
  }
  const buttons = (out: string) => [...out.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1])

  it('confirm 有按钮；venue 先写步骤，能点才给按钮', () => {
    const out = html([ticket({})])
    expect(out).toContain('挡住开仓 · OKX')
    expect(out).toContain('超频成交')
    expect(out).toContain('要做：确认超频成交已经停了')
    expect(out).toContain('放开这个市场的加仓单')
    expect(buttons(out)).toEqual(['处理…'])
    const venue = ticket({ action: 'venue', todo: '到场所处理那部分仓' })
    expect(html([venue])).toContain('先到交易所处理：到场所处理那部分仓')
    expect(buttons(html([venue]))).toEqual(['交易所处理好了…'])
    const waiting = html([{ ...venue, missing: '场所上还有 0.1', releasable: false }])
    expect(waiting).toContain('场所上还有 0.1')
    expect(buttons(waiting)).toEqual([])
  })

  it('auto 和 none 只显示；市场读不到照实说', () => {
    const auto = html([ticket({ action: 'auto', missing: '引擎确认恢复后自己关', releasable: false })])
    expect(auto).toContain('引擎确认恢复后自己关')
    expect(buttons(auto)).toEqual([])
    // 引擎就算把 none 标成能点，也不给按钮
    expect(buttons(html([ticket({ action: 'none' })]))).toEqual([])
    expect(html([ticket({ market: '' })])).toContain('读不到是哪个市场')
    expect(html([ticket({ market: '*' })])).toContain('全部市场')
  })

  it('给了实例和账户就写它们，没给才写市场', () => {
    const both = html([ticket({ strategy_id: 'trend-btc', account: 'OKX-001' })])
    expect(both).toContain('挡住开仓 · trend-btc · OKX-001')
    expect(both).not.toContain('挡住开仓 · OKX<')
    expect(html([ticket({ account: 'OKX-001' })])).toContain('挡住开仓 · OKX-001')
    expect(html([ticket({})])).toContain('挡住开仓 · OKX<')
    const stop = { kind: 'account_drawdown_stop' }
    expect(html([ticket({ ...stop, account: 'crypto_okx-live' })])).toContain('账户回撤停止 · crypto_okx-live')
    expect(html([ticket({ ...stop, account: 'daily' })])).toContain('账户回撤停止 · 日终账户回撤闸')
  })

  it('例外单读不到：说明白，不给按钮，不把 "*" 当市场，件数照算', () => {
    const out = html([
      ticket({
        id: 'exception-queue',
        kind: 'exception_queue_unreadable',
        market: '*',
        account: 'OKX-001',
        why: '例外单队列读不出: bad json',
        since: null,
        action: 'none',
        todo: '修好或移走这个文件, 修好前不开新仓',
        releases: '',
        missing: '例外单队列读不出',
        releasable: false,
        token: '',
      }),
    ])
    expect(out).toContain('例外单读不到')
    expect(out).toContain('现在有哪些单子挡着开仓不知道')
    expect(out).toContain('例外单队列读不出: bad json')
    expect(out).toContain('修好前不开新仓')
    expect(out).toContain('要处理 · ')
    expect(out).not.toContain('全部市场')
    expect(out).not.toContain('挡住开仓 ·')
    expect(buttons(out)).toEqual([])
  })

  it('回撤停止单写百分数，读不到的不猜；还差什么时不给按钮、原话只写一次', () => {
    const stop = ticket({ kind: 'account_drawdown_stop', releases: '解除后高点不变', drawdown_pct: '16.00' })
    const out = html([stop])
    expect(out).toContain('账户回撤停止 · OKX')
    expect(out).toContain('当前回撤 16.00% · 停止线 读不到 · 下一条停止线 读不到')
    expect(out).toContain('data-drawdown-stop')
    expect(buttons(out)).toContain('恢复')
    const missing = '现在解不了: 读不到当前回撤'
    const stuck = html([{ ...stop, missing, releasable: false, releases: missing }])
    expect(stuck.split(missing)).toHaveLength(2)
    expect(buttons(stuck)).not.toContain('恢复')
  })

  it('每张都摆出来并计数；交易锁锁着时灰掉；回撤停止单的按钮是「恢复」', () => {
    const rows = Array.from({ length: 8 }, (_, at) => ticket({ id: `ex-${at}` }))
    expect(buttons(html(rows))).toHaveLength(8)
    expect(html(rows)).toMatch(/要处理 · \d+ 件/)
    const locked = html([ticket({ kind: 'account_drawdown_stop' })], true)
    expect(locked).toMatch(/<button[^>]*disabled=""[^>]*>恢复<\/button>/)
    expect(locked).toContain('先解开顶栏的交易锁')
  })
})

describe('上次平仓没平完', () => {
  const own = [{ instrumentId: 'BTC-USDT-SWAP.OKX', side: 'LONG' as const, quantity: '3' }]
  const render = (patch: Partial<EngineInstance>) =>
    renderToString(
      <I18nProvider i18n={i18n}>
        <AttentionList
          snapshot={snapshot({ instances: [instance(patch)] })}
          store={{ subscribe: () => () => {}, get: () => ({ view: null }) } as unknown as EngineStore}
          current
          onSelect={() => {}}
        />
      </I18nProvider>,
    ).replaceAll('<!-- -->', '')

  it('进要处理且不折叠，带「平仓并停止…」；引擎不带这个字段时什么都没有', () => {
    const out = render({ closeUnfinished: true, ownPositions: own })
    expect(out).toContain('trend-btc 上次平仓没平完，请再点一次')
    expect(out).toContain('平仓并停止…')
    const items = attentionItems(snapshot({ instances: [instance({ closeUnfinished: true })] }), {}, [])
    expect(bySeverity(items).severe.map((item) => item.key)).toContain('close:trend-btc')
    expect(render({ ownPositions: own })).not.toContain('上次平仓没平完')
  })

  it('停了的实例只说事，不给按钮', () => {
    const out = render({ closeUnfinished: true, state: 'stopped', ownPositions: own })
    expect(out).toContain('上次平仓没平完')
    expect(out).not.toContain('平仓并停止…')
  })
})
