// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { runInBackground } from '../priority.ts'
import { createProvider, UpstreamError, type ProviderZone } from './http.ts'

/** 假时钟：sleep 直接把时间拨过去，记下每次请求发出的时刻。 */
function rig(statuses: number[] = []) {
  let clock = 1_000_000
  const sent: number[] = []
  const provider = createProvider({
    name: '东方财富',
    gapMs: 1000,
    jitterMs: 400,
    coolMs: 60_000,
    now: () => clock,
    random: () => 0.5,
    sleep: async (ms) => {
      clock += ms
    },
    fetch: async () => {
      sent.push(clock)
      clock += 50
      const status = statuses.shift() ?? 200
      return new Response(status === 200 ? '{"ok":1}' : 'no', { status })
    },
  })
  return { provider, sent, advance: (ms: number) => (clock += ms) }
}

const json = (body: Uint8Array) => JSON.parse(new TextDecoder().decode(body)) as unknown

describe('一家上游的请求口', () => {
  it('串行发，两次请求之间至少间隔 gap + 抖动（从上一次回来算）', async () => {
    const { provider, sent } = rig()
    await Promise.all([provider.request('a', json), provider.request('b', json), provider.request('c', json)])
    expect(sent).toHaveLength(3)
    expect(sent[1] - sent[0]).toBeGreaterThanOrEqual(1000 + 200)
    expect(sent[2] - sent[1]).toBeGreaterThanOrEqual(1000 + 200)
  })

  it('403 不重试；连续 3 次失败熔断，冷却期内的请求直接失败、带原因，不发出去', async () => {
    const { provider, sent, advance } = rig([403, 500, 403])
    await expect(provider.request('a', json)).rejects.toThrow('东方财富：上游拒绝（403）')
    expect(sent).toHaveLength(1)
    await expect(provider.request('b', json)).rejects.toThrow('上游回了 500')
    await expect(provider.request('c', json)).rejects.toThrow(UpstreamError)
    expect(provider.health()).toMatchObject({ state: 'cooling', failures: 3 })
    await expect(provider.request('d', json)).rejects.toThrow('东方财富连续 3 次失败，暂停到')
    expect(sent).toHaveLength(3)
    advance(60_000)
    await expect(provider.request('e', json)).resolves.toEqual({ ok: 1 })
    expect(provider.health()).toMatchObject({ state: 'ok', failures: 0 })
  })

  it('熔断原因里暂停到几点按给的时区写：A 股写北京时间，不给是 UTC', async () => {
    // #1801：界面上原先写「暂停到 07:11:39（UTC）」，看 A 股的人对不上钟。
    const at = Date.parse('2026-11-12T07:10:39Z')
    const pausedText = async (zone?: ProviderZone) => {
      const provider = createProvider({
        name: '东方财富行情（push2）',
        gapMs: 0,
        coolMs: 60_000,
        now: () => at,
        fetch: async () => new Response('no', { status: 502 }),
        ...(zone ? { zone } : {}),
      })
      for (const path of ['a', 'b', 'c']) await expect(provider.request(path, json)).rejects.toThrow('上游回了 502')
      return provider.request('d', json).then(
        () => '',
        (error: unknown) => (error as Error).message,
      )
    }
    expect(await pausedText({ name: '北京时间', offsetMs: 8 * 3_600_000 })).toBe(
      '东方财富行情（push2）连续 3 次失败，暂停到 15:11:39（北京时间）：上游回了 502',
    )
    expect(await pausedText()).toContain('暂停到 07:11:39（UTC）')
  })

  it('限速快照（#3002）：排着的个数、最早一个等了多久、预计还要多久，发完回到空闲；最近一分钟发出与被限', async () => {
    let clock = 1_000_000
    const gates: (() => void)[] = []
    const provider = createProvider({
      name: '东方财富',
      gapMs: 1000,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms
      },
      // 回应由测试放行：第一个在途时，后面的都在排队
      fetch: () => new Promise<Response>((resolve) => gates.push(() => resolve(new Response('{"ok":1}')))),
    })
    expect(provider.rate()).toMatchObject({ rpm: 60, queued: 0, etaMs: 0, oldestWaitMs: null, cooling: null })
    const all = ['a', 'b', 'c', 'd'].map((path) => provider.request(path, json))
    await Promise.resolve()
    await expect.poll(() => gates.length).toBe(1)
    clock += 300
    const busy = provider.rate()
    expect(busy.inflight).toBe(1)
    expect(busy.queued).toBe(3)
    expect(busy.oldestWaitMs).toBe(300)
    // 在途的按现在回来算：之后三个各隔 1 秒
    expect(busy.etaMs).toBe(3000)
    for (let sent = 1; sent <= 4; sent += 1) {
      await expect.poll(() => gates.length).toBe(sent)
      gates[sent - 1]()
    }
    await Promise.all(all)
    const idle = provider.rate()
    expect(idle).toMatchObject({ queued: 0, inflight: 0, etaMs: 0, oldestWaitMs: null })
    expect(idle.minute).toEqual({ sent: 4, limited: 3, rejected: 0, remaining: 56 })
    clock += 60_000
    expect(provider.rate().minute).toEqual({ sent: 0, limited: 0, rejected: 0, remaining: 60 })
  })

  it('限速快照：冷却按出错原因分（429、403、超时、连不上、别的），写剩几秒；冷却中被拒的计数', async () => {
    const cooled = async (respond: () => Promise<Response>) => {
      let clock = 0
      const provider = createProvider({ name: 'x', gapMs: 0, coolMs: 60_000, now: () => clock, fetch: respond })
      for (const path of ['a', 'b', 'c']) await provider.request(path, json).catch(() => {})
      await provider.request('d', json).catch(() => {})
      clock += 20_000
      return provider.rate()
    }
    const r429 = await cooled(async () => new Response('', { status: 429 }))
    expect(r429.cooling).toEqual({ remainingMs: 40_000, cause: 'rate_limited', reason: '上游回了 429', failures: 3 })
    expect(r429.minute).toMatchObject({ sent: 3, rejected: 1 })
    expect((await cooled(async () => new Response('', { status: 403 }))).cooling?.cause).toBe('refused')
    expect((await cooled(async () => new Response('', { status: 502 }))).cooling?.cause).toBe('upstream')
    const offline = await cooled(async () => {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'ECONNREFUSED' }) })
    })
    expect(offline.cooling).toMatchObject({ cause: 'network', reason: '连不上（对方拒绝连接）' })
  })

  it('限速快照：排队时被取消的出队，不留在计数里', async () => {
    let clock = 0
    const provider = createProvider({
      name: 'x',
      gapMs: 1000,
      now: () => clock,
      sleep: (_ms, signal) =>
        new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason))),
      fetch: async () => new Response('{"ok":1}'),
    })
    await provider.request('a', json)
    const stop = new AbortController()
    const waiting = provider.request('b', json, { signal: stop.signal })
    await expect.poll(() => provider.rate().queued).toBe(1)
    stop.abort(new Error('不要了'))
    await expect(waiting).rejects.toThrow('不要了')
    expect(provider.rate().queued).toBe(0)
    expect(provider.rate().minute.limited).toBe(1)
  })

  it('限速快照：排在前一个请求后面、还没轮到就被取消的，立刻出队，不等前一个回来（#3003 评审）', async () => {
    let clock = 0
    const gates: (() => void)[] = []
    const provider = createProvider({
      name: 'x',
      gapMs: 1000,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms
      },
      fetch: () => new Promise<Response>((resolve) => gates.push(() => resolve(new Response('{"ok":1}')))),
    })
    const first = provider.request('a', json)
    await expect.poll(() => gates.length).toBe(1)
    const stop = new AbortController()
    const behind = provider.request('b', json, { signal: stop.signal })
    expect(provider.rate().queued).toBe(1)
    stop.abort(new Error('不要了'))
    // 前一个还在途：被取消的那个已经不算排队，也不算预计等待
    expect(provider.rate()).toMatchObject({ queued: 0, inflight: 1, oldestWaitMs: null, etaMs: 0 })
    gates[0]()
    await first
    await expect(behind).rejects.toThrow('不要了')
    // 轮到它时不发、也不记被限
    expect(gates).toHaveLength(1)
    expect(provider.rate().minute).toMatchObject({ sent: 1, limited: 0 })
  })

  it('格式认不出也算失败（参与熔断），原因写清楚', async () => {
    const { provider } = rig()
    await expect(
      provider.request('a', () => {
        throw new Error('x')
      }),
    ).rejects.toThrow('东方财富：返回的不是认得的格式')
    expect(provider.health().failures).toBe(1)
  })

  it('响应头回来了、正文停住：超时写中文原因，不漏浏览器的英文原文（东方财富 push2his 从境外出口实测）', async () => {
    const provider = createProvider({
      name: '东方财富行情',
      gapMs: 0,
      timeoutMs: 30,
      fetch: async (_url, init) => {
        const signal = init?.signal as AbortSignal
        // 正文一直不结束：等请求的 signal 中止时以它的原因出错（同 undici 的行为）。
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"rc":0,'))
            signal.addEventListener('abort', () => controller.error(signal.reason), { once: true })
          },
        })
        return new Response(body, { status: 200 })
      },
    })
    const failure = provider.request('a', json)
    await expect(failure).rejects.toThrow('东方财富行情：请求超时（正文没读完）')
    await expect(failure).rejects.not.toThrow(/aborted due to timeout/)
    await expect(failure).rejects.toMatchObject({ failure: 'timeout' })
    expect(provider.health().failures).toBe(1)
  })

  it('连不上时原因按错误码写成中文（undici 只抛「fetch failed」）', async () => {
    const failing = (code: string) =>
      createProvider({
        name: '东方财富行情',
        gapMs: 0,
        fetch: async () => {
          throw new TypeError('fetch failed', { cause: Object.assign(new Error('Connect Timeout Error'), { code }) })
        },
      })
    await expect(failing('UND_ERR_CONNECT_TIMEOUT').request('a', json)).rejects.toThrow(
      '东方财富行情：连不上（建立连接超时）',
    )
    await expect(failing('UND_ERR_SOCKET').request('a', json)).rejects.toThrow('连不上（对方断开了连接）')
    await expect(failing('EWHATEVER').request('a', json)).rejects.toThrow('连不上（网络错误 EWHATEVER）')
    await expect(failing('UND_ERR_SOCKET').request('a', json)).rejects.not.toThrow(/fetch failed/)
  })

  it('optional：404 是「还没有」，返回 null、不算失败', async () => {
    const { provider } = rig([404])
    await expect(provider.optional('a', json)).resolves.toBeNull()
    expect(provider.health().failures).toBe(0)
  })

  it('后台请求让前台先走：前台队列里还有请求时，后台的等它们发完', async () => {
    const { provider, sent } = rig()
    const order: string[] = []
    const mark = (name: string) => () => void order.push(name)
    const all = [
      runInBackground(() => provider.request('bg', json)).then(mark('bg')),
      provider.request('live1', json).then(mark('live1')),
      provider.request('live2', json).then(mark('live2')),
    ]
    await Promise.all(all)
    expect(order).toEqual(['live1', 'live2', 'bg'])
    expect(sent).toHaveLength(3)
  })

  it('前台一页一页顺序翻（拿到上一页才发下一页）时，后台请求不插到两页中间：下一页在间隔里就排进来了', async () => {
    // 这里的 sleep 让出一轮事件循环再拨钟：真实的等待期间，翻页的调用方早就把下一页发出去了。
    let clock = 1_000_000
    const sent: string[] = []
    const provider = createProvider({
      name: 'test',
      gapMs: 1000,
      now: () => clock,
      random: () => 0,
      sleep: async (ms) => {
        await new Promise((resolve) => setTimeout(resolve, 0))
        clock += ms
      },
      fetch: async (input) => {
        sent.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
        clock += 50
        return new Response('{"ok":1}')
      },
    })
    const pages = (async () => {
      for (const page of ['p1', 'p2', 'p3']) await provider.request(page, json)
    })()
    const background = runInBackground(() => provider.request('bg', json))
    await Promise.all([pages, background])
    expect(sent).toEqual(['p1', 'p2', 'p3', 'bg'])
  })

  it('前台排空后已经安静满一个 gapMs：后台请求不再多等', async () => {
    const { provider, sent, advance } = rig()
    await provider.request('live', json)
    advance(5000)
    const before = sent.length
    await runInBackground(() => provider.request('bg', json))
    expect(sent).toHaveLength(before + 1)
    // 发出的时刻就是现在：没有为「安静期」再睡。
    expect(sent.at(-1)).toBe(1_000_000 + 50 + 5000)
  })

  it('后台请求等待期间被取消，就以取消的原因拒绝，不发出去', async () => {
    const { provider, sent } = rig()
    const controller = new AbortController()
    const live = provider.request('live', json)
    const background = runInBackground(() => provider.request('bg', json, { signal: controller.signal }))
    controller.abort(new Error('停'))
    await expect(background).rejects.toThrow('停')
    await live
    expect(sent).toHaveLength(1)
  })

  /** sleep 停在原地等 wake：请求在两次之间的间隔上停住，用来在这时插进别的请求。 */
  function paced() {
    let clock = 1_000_000
    const sent: [string, number][] = []
    const sleeping: (() => void)[] = []
    const provider = createProvider({
      name: 'x',
      gapMs: 1000,
      now: () => clock,
      random: () => 0,
      sleep: (ms, signal) =>
        new Promise<void>((resolve, reject) => {
          const done = () => {
            clock += ms
            resolve()
          }
          // 被叫停的等待从队里拿掉：放行它不该拨钟
          signal?.addEventListener(
            'abort',
            () => {
              sleeping.splice(sleeping.indexOf(done), 1)
              reject(signal.reason)
            },
            { once: true },
          )
          sleeping.push(done)
        }),
      fetch: async (input) => {
        sent.push([typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, clock])
        return new Response('{"ok":1}')
      },
    })
    const wake = () => sleeping.shift()!()
    const waits = (count: number) => expect.poll(() => sleeping.length).toBe(count)
    return { provider, sent, wake, waits }
  }

  it('后台请求已经在等间隔、这时来了前台请求：间隔到了发前台的，后台的再等下一个间隔', async () => {
    const { provider, sent, wake, waits } = paced()
    await runInBackground(() => provider.request('first', json))
    const background = runInBackground(() => provider.request('bg', json))
    await waits(1)
    const live = provider.request('live', json)
    wake()
    await waits(1)
    wake()
    await Promise.all([live, background])
    expect(sent).toEqual([
      ['first', 1_000_000],
      ['live', 1_001_000],
      ['bg', 1_002_000],
    ])
  })

  it('等间隔时排着的一个被取消：当场以取消的原因拒绝、不发它，剩下的照样等满间隔', async () => {
    const { provider, sent, wake, waits } = paced()
    await provider.request('first', json)
    const stop = new AbortController()
    const gone = provider.request('gone', json, { signal: stop.signal })
    const kept = provider.request('kept', json)
    await waits(1)
    stop.abort(new Error('不要了'))
    await expect(gone).rejects.toThrow('不要了')
    await waits(1)
    wake()
    await kept
    expect(sent).toEqual([
      ['first', 1_000_000],
      ['kept', 1_001_000],
    ])
  })
})
