// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { DEFAULT_VOICE_PREFS, type VoicePrefs } from '../../panels/kit/alerts/voice-prefs'
import type { VoiceEvent } from '../../panels/kit/alerts/voice-text'
import type { Silence } from '../../connections/service/monitor'
import { CN_FEED_MAX_PAGES, followCnWatchFeed } from './cn-watch-feed'
import { pickVoice, sortVoices } from './speech'
import { foldMerge } from './voice-notice'
import {
  createVoiceBroadcaster,
  silencedIds,
  stuckAfterMs,
  voiceSync,
  type VoiceBroadcastDeps,
} from './voice-broadcast'

type Said = {
  text: string
  lang: string
  rate: number
  volume: number
  voice: string | null
  end: () => void
  fail: (error: string) => void
}

const VOICES = [
  { voiceURI: 'en', name: 'Samantha', lang: 'en-US' },
  { voiceURI: 'tw', name: 'Mei-Jia', lang: 'zh-TW' },
  { voiceURI: 'cn', name: 'Tingting', lang: 'zh-CN' },
] as SpeechSynthesisVoice[]

/** 假的引擎：记下念了什么；念完要测试自己喊 end（真的引擎是异步的）。 */
function rig(patch: Partial<VoicePrefs> = {}, deps: Partial<VoiceBroadcastDeps> = {}) {
  const said: Said[] = []
  let cancels = 0
  let prefs: VoicePrefs = { ...DEFAULT_VOICE_PREFS, on: true, ...patch }
  let unlocked = true
  let muted = false
  const timers: { run: () => void; ms: number; live: boolean }[] = []
  const merged: { lead: string; items: number; text: string }[] = []
  let locked = 0
  const broadcaster = createVoiceBroadcaster({
    engine: () => ({
      speak(utterance) {
        said.push({
          text: utterance.text,
          lang: utterance.lang,
          rate: utterance.rate,
          volume: utterance.volume,
          voice: utterance.voice?.voiceURI ?? null,
          end: () => utterance.onend?.call(utterance, {} as SpeechSynthesisEvent),
          fail: (error) => utterance.onerror?.call(utterance, { error } as SpeechSynthesisErrorEvent),
        })
      },
      cancel() {
        cancels += 1
      },
      getVoices: () => VOICES,
    }),
    utter: (text) => ({ text }) as SpeechSynthesisUtterance,
    prefs: () => prefs,
    muted: () => muted,
    unlocked: () => unlocked,
    relock: () => {
      unlocked = false
    },
    uiLang: () => 'zh',
    onMerged: (lead, events, text) => merged.push({ lead: lead.id, items: events.length, text }),
    onLocked: () => {
      locked += 1
    },
    setTimer: (run, ms) => {
      const timer = { run, ms, live: true }
      timers.push(timer)
      return timer
    },
    clearTimer: (timer) => {
      ;(timer as { live: boolean }).live = false
    },
    ...deps,
  })
  return {
    broadcaster,
    said,
    merged,
    timers,
    cancels: () => cancels,
    locked: () => locked,
    set: (next: Partial<VoicePrefs>) => {
      prefs = { ...prefs, ...next }
    },
    lock: () => {
      unlocked = false
    },
    unlock: () => {
      unlocked = true
    },
    mute: (on: boolean) => {
      muted = on
    },
  }
}

const ev = (kind: string, name: string, at: number): VoiceEvent => ({
  kind: 'cn',
  id: `${kind}-${at}`,
  at,
  facts: { kind, subject: '605990.XSHG', name },
})

describe('语音播报器', () => {
  it('一条念整句，用第一个中文语音（zh-CN 最前），语速、音量照设置', async () => {
    const r = rig({ rate: 1.5, volume: 40 })
    await r.broadcaster.push([ev('cn.limit_up', '模拟沪主板', 1)])
    expect(r.said).toHaveLength(1)
    expect(r.said[0]).toMatchObject({
      text: '模拟沪主板，六零五九九零，涨停',
      lang: 'zh-CN',
      voice: 'cn',
      rate: 1.5,
      volume: 0.4,
    })
  })

  it('念着的时候来的不丢：排着，这一句念完合成一句「另有 N 条」，并报给提示是哪几条', async () => {
    const r = rig()
    await r.broadcaster.push([ev('cn.limit_up', '模拟沪主板', 1)])
    await r.broadcaster.push([ev('cn.limit_broken', '模拟沪主板', 2)])
    await r.broadcaster.push([ev('cn.resealed', '模拟沪主板', 3)])
    // 第一句还没念完，后两条排着，没有开口。
    expect(r.said).toHaveLength(1)
    expect(r.broadcaster.pending()).toBe(3)
    r.said[0]!.end()
    expect(r.said.map((item) => item.text)).toEqual(['模拟沪主板，六零五九九零，涨停', '模拟沪主板回封，另有一条'])
    expect(r.merged).toEqual([{ lead: 'cn.resealed-3', items: 2, text: '模拟沪主板回封，另有一条' }])
    r.said[1]!.end()
    expect(r.broadcaster.pending()).toBe(0)
  })

  it('同时到的几条直接合成一句', async () => {
    const r = rig()
    await r.broadcaster.push([ev('cn.limit_up', '甲', 1), ev('cn.limit_up', '乙', 2), ev('cn.limit_up', '丙', 3)])
    expect(r.said.map((item) => item.text)).toEqual(['丙涨停，另有两条'])
    expect(r.merged).toHaveLength(1)
  })

  it('只念选了的档：默认不念记录档（快速拉升、板块异动）', async () => {
    const r = rig()
    await r.broadcaster.push([ev('cn.rocket', '甲', 1), ev('cn.board', '银行', 2)])
    expect(r.said).toHaveLength(0)
    r.set({ tiers: ['record'] })
    await r.broadcaster.push([ev('cn.rocket', '甲', 3)])
    expect(r.said.map((item) => item.text)).toEqual(['甲，六零五九九零，快速拉升'])
  })

  it('关着、顶栏静音时不念；静默里的事件不念', async () => {
    const r = rig(
      { on: false },
      { silenced: async (events) => new Set(events.filter((e) => e.id.endsWith('-2')).map((e) => e.id)) },
    )
    await r.broadcaster.push([ev('cn.limit_up', '甲', 1)])
    r.set({ on: true })
    r.mute(true)
    await r.broadcaster.push([ev('cn.limit_up', '甲', 1)])
    expect(r.said).toHaveLength(0)
    r.mute(false)
    await r.broadcaster.push([ev('cn.limit_up', '甲', 2)])
    expect(r.said).toHaveLength(0)
    await r.broadcaster.push([ev('cn.limit_up', '甲', 3)])
    expect(r.said).toHaveLength(1)
  })

  it('还没解锁：不念，报一次怎么办；解锁后照常念', async () => {
    const r = rig()
    r.lock()
    await r.broadcaster.push([ev('cn.limit_up', '甲', 1)])
    await r.broadcaster.push([ev('cn.limit_up', '甲', 2)])
    expect(r.said).toHaveLength(0)
    expect(r.locked()).toBe(1)
    r.unlock()
    await r.broadcaster.push([ev('cn.limit_up', '甲', 3)])
    expect(r.said).toHaveLength(1)
  })

  it('引擎说 not-allowed：记回没解锁，下一条不念并报一次', async () => {
    const r = rig()
    await r.broadcaster.push([ev('cn.limit_up', '甲', 1)])
    r.said[0]!.fail('not-allowed')
    await r.broadcaster.push([ev('cn.limit_up', '甲', 2)])
    expect(r.said).toHaveLength(1)
    expect(r.locked()).toBe(1)
  })

  it('一句卡住（end 不来）到时取消，接着念排着的', async () => {
    const r = rig()
    await r.broadcaster.push([ev('cn.limit_up', '甲', 1)])
    await r.broadcaster.push([ev('cn.limit_broken', '甲', 2)])
    const stuck = r.timers[0]!
    expect(stuck.ms).toBe(stuckAfterMs(r.said[0]!.text, 1))
    stuck.run()
    expect(r.cancels()).toBe(1)
    expect(r.said.map((item) => item.text)).toEqual(['甲，六零五九九零，涨停', '甲，六零五九九零，炸板'])
    // 卡住那句后来又报 end：不会再念一遍。
    r.said[0]!.end()
    expect(r.said).toHaveLength(2)
  })

  it('试听打断正在念的，念完回报；排着的接着念', async () => {
    const r = rig({ voice: 'en' })
    await r.broadcaster.push([ev('cn.limit_up', 'Alpha', 1)])
    await r.broadcaster.push([ev('cn.limit_up', 'Beta', 2)])
    const results: boolean[] = []
    expect(r.broadcaster.preview('hello', (ok) => results.push(ok))).toBe(true)
    expect(r.cancels()).toBe(1)
    expect(r.said.at(-1)).toMatchObject({ text: 'hello', lang: 'en-US', voice: 'en' })
    // 被打断的那句报 end（真引擎报 interrupted）也不接着念。
    r.said[0]!.end()
    expect(r.said).toHaveLength(2)
    r.said[1]!.end()
    expect(results).toEqual([true])
    // 选了英文语音：排着的那条念英文句子。
    expect(r.said.at(-1)!.text).toBe('Beta, 6 0 5 9 9 0, hit limit up')
  })

  it('试听没念成：回报引擎的错误码（设置页照它说原因）', () => {
    const r = rig()
    const results: [boolean, string | undefined][] = []
    r.broadcaster.preview('hello', (ok, reason) => results.push([ok, reason]))
    r.said[0]!.fail('synthesis-failed')
    expect(results).toEqual([[false, 'synthesis-failed']])
  })

  it('关掉：停下、清空排着的', async () => {
    const r = rig()
    await r.broadcaster.push([ev('cn.limit_up', '甲', 1)])
    await r.broadcaster.push([ev('cn.limit_up', '甲', 2)])
    r.broadcaster.stop()
    expect(r.broadcaster.pending()).toBe(0)
    r.said[0]!.end()
    expect(r.said).toHaveLength(1)
  })
})

describe('语音的挑法', () => {
  it('中文在前（zh-CN 最前）；选定的在就用它，没了或没选用第一个中文的；没有中文的交给浏览器默认', () => {
    expect(sortVoices(VOICES).map((voice) => voice.uri)).toEqual(['cn', 'tw', 'en'])
    expect(pickVoice(VOICES, 'en')?.voiceURI).toBe('en')
    expect(pickVoice(VOICES, 'gone')?.voiceURI).toBe('cn')
    expect(pickVoice(VOICES, '')?.voiceURI).toBe('cn')
    expect(pickVoice([], '')).toBeNull()
  })

  it('没有中文语音、选「自动」：用浏览器的默认语音（没标默认就是第一个），句子跟它的语言（Codex 评审 #3051）', async () => {
    const english = [
      { voiceURI: 'alex', name: 'Alex', lang: 'en-GB', default: false },
      { voiceURI: 'samantha', name: 'Samantha', lang: 'en-US', default: true },
    ] as SpeechSynthesisVoice[]
    expect(pickVoice(english, '')?.voiceURI).toBe('samantha')
    expect(pickVoice([english[0]!], '')?.voiceURI).toBe('alex')
    const engine = { speak: (u: SpeechSynthesisUtterance) => spoken.push(u), cancel() {}, getVoices: () => english }
    const spoken: SpeechSynthesisUtterance[] = []
    const b = createVoiceBroadcaster({
      engine: () => engine,
      utter: (text) => ({ text }) as SpeechSynthesisUtterance,
      prefs: () => ({ ...DEFAULT_VOICE_PREFS, on: true }),
      muted: () => false,
      unlocked: () => true,
      uiLang: () => 'zh',
    })
    await b.push([ev('cn.limit_up', '模拟沪主板', 1)])
    expect(spoken[0]).toMatchObject({ text: '6 0 5 9 9 0, hit limit up', lang: 'en-US' })
  })
})

describe('跟着设置起停', () => {
  it('打开顶栏静音：停下正在念的、清空排着的；开关的开与关起停异动轮询（Codex 评审 #3051）', () => {
    const on = { on: true, muted: false }
    expect(voiceSync(null, on)).toEqual({ startFeed: true, stopFeed: false, stopSpeech: false })
    expect(voiceSync(on, { on: true, muted: true })).toEqual({ startFeed: false, stopFeed: false, stopSpeech: true })
    expect(voiceSync({ on: true, muted: true }, on)).toEqual({ startFeed: false, stopFeed: false, stopSpeech: false })
    expect(voiceSync(on, { on: false, muted: false })).toEqual({ startFeed: false, stopFeed: true, stopSpeech: true })
    expect(voiceSync(null, { on: false, muted: true })).toEqual({
      startFeed: false,
      stopFeed: false,
      stopSpeech: false,
    })
  })
})

describe('静默', () => {
  it('时段内、事件码与对象对得上（没写的算都对得上）才算静默', () => {
    const events = [ev('cn.limit_up', '甲', 100), ev('cn.limit_broken', '甲', 100), ev('cn.limit_up', '甲', 300)]
    const silence = (patch: Partial<Silence>): Silence => ({ id: 's', from: 50, to: 200, note: '', ...patch })
    expect([...silencedIds(events, [silence({ code: 'cn.limit_up' })])]).toEqual(['cn.limit_up-100'])
    expect([...silencedIds(events, [silence({ subject: '605990.XSHG' })])]).toEqual([
      'cn.limit_up-100',
      'cn.limit_broken-100',
    ])
    expect([...silencedIds(events, [silence({ subject: '600000.XSHG' })])]).toEqual([])
  })
})

describe('A 股异动的新条目', () => {
  it('第一次拉到的只记下；之后新出现的（带要点的）按时间从旧到新报', async () => {
    const pages = [
      [{ id: 'old', ts: 1, facts: { kind: 'cn.limit_up', subject: 'a' } }],
      [
        { id: 'n2', ts: 3, facts: { kind: 'cn.limit_up', subject: 'a' } },
        { id: 'n1', ts: 2, facts: { kind: 'cn.limit_up', subject: 'a' } },
        { id: 'plain', ts: 4 },
        { id: 'old', ts: 1, facts: { kind: 'cn.limit_up', subject: 'a' } },
      ],
    ]
    const timers: (() => void)[] = []
    const got: string[][] = []
    let read = 0
    const stop = followCnWatchFeed((entries) => got.push(entries.map((entry) => entry.id)), {
      list: async () => ({ entries: pages[Math.min(read++, 1)] as never, hasMore: false, unreadCount: 0, sources: [] }),
      setTimer: (run) => timers.push(run),
      clearTimer: () => {},
    })
    for (let i = 0; i < 20; i++) await Promise.resolve()
    expect(got).toEqual([])
    timers.shift()!()
    for (let i = 0; i < 20; i++) await Promise.resolve()
    expect(got).toEqual([['n1', 'n2']])
    timers.shift()!()
    for (let i = 0; i < 20; i++) await Promise.resolve()
    expect(got).toEqual([['n1', 'n2']])
    stop()
  })
})

describe('A 股异动的新条目：往回翻页（Codex 评审 #3051）', () => {
  const entry = (id: string, ts: number) => ({ id, ts, facts: { kind: 'cn.limit_up', subject: 'a' } })
  type Call = { limit: number; before?: string }
  /** 收件箱按时间倒序、每页 size 条，像服务那样按 before 往旧翻。 */
  const inbox = (all: () => ReturnType<typeof entry>[], size: number, calls: Call[]) => async (options: Call) => {
    calls.push(options)
    const list = all()
    const from = options.before ? list.findIndex((item) => item.id === options.before) + 1 : 0
    const entries = list.slice(from, from + Math.min(size, options.limit))
    return { entries: entries as never, hasMore: from + entries.length < list.length, unreadCount: 0, sources: [] }
  }
  const settle = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve()
  }

  it('两次之间来的比一页多：按 before 往回翻到见过的那条为止，一条不漏', async () => {
    let all = [entry('old', 1)]
    const calls: Call[] = []
    const timers: (() => void)[] = []
    const got: string[][] = []
    const stop = followCnWatchFeed((entries) => got.push(entries.map((item) => item.id)), {
      list: inbox(() => all, 2, calls),
      setTimer: (run) => timers.push(run),
      clearTimer: () => {},
    })
    await settle()
    all = [entry('n5', 6), entry('n4', 5), entry('n3', 4), entry('n2', 3), entry('n1', 2), ...all]
    timers.shift()!()
    await settle()
    expect(got).toEqual([['n1', 'n2', 'n3', 'n4', 'n5']])
    // 第二轮：第一页、按第一页最后一条往回翻，翻到 old（见过的）停。
    expect(calls.slice(1).map((call) => call.before)).toEqual([undefined, 'n4', 'n2'])
    stop()
  })

  it('一直翻不到见过的：翻到页数上限就停，报出被截掉', async () => {
    let all: ReturnType<typeof entry>[] = []
    const timers: (() => void)[] = []
    const got: string[][] = []
    const truncated: number[] = []
    const stop = followCnWatchFeed((entries) => got.push(entries.map((item) => item.id)), {
      list: inbox(() => all, 1, []),
      setTimer: (run) => timers.push(run),
      clearTimer: () => {},
      onTruncated: (pages) => truncated.push(pages),
    })
    await settle()
    all = Array.from({ length: CN_FEED_MAX_PAGES + 5 }, (_, i) => entry(`n${i}`, 1000 - i))
    timers.shift()!()
    for (let i = 0; i < 10; i++) await settle()
    expect(got[0]).toHaveLength(CN_FEED_MAX_PAGES)
    expect(truncated).toEqual([CN_FEED_MAX_PAGES])
    stop()
  })
})

describe('合并之后提示怎么显示', () => {
  const merged = (spoken: string, items: [string, boolean][]) =>
    ({ kind: 'merged', spoken, items: items.map(([id, own]) => ({ id, own, label: `行${id}` })) }) as const

  it('全是有自己提示的（价格告警）：只在那几条上加标记，不弹新提示', () => {
    const { marks, toast } = foldMerge(
      null,
      merged('甲，另有两条', [
        ['a', true],
        ['b', true],
        ['c', true],
      ]),
    )
    expect(toast).toBeNull()
    expect([...marks.keys()]).toEqual(['a', 'b', 'c'])
    expect(marks.get('b')).toEqual({ others: 2, spoken: '甲，另有两条' })
  })

  it('含没有自己提示的（A 股异动）：有提示的加标记，再给一条提示列出没提示的那几条', () => {
    const { marks, toast } = foldMerge(
      null,
      merged('乙，另有两条', [
        ['x', false],
        ['a', true],
        ['y', false],
      ]),
    )
    expect([...marks.keys()]).toEqual(['a'])
    expect(toast).toEqual({ count: 3, spoken: '乙，另有两条', labels: ['行x', '行y'] })
  })

  it('那一条提示还开着时，后来的合并接着它累加（条数相加，新的排前，句子换成最近的）', () => {
    const first = foldMerge(
      null,
      merged('乙，另有一条', [
        ['x', false],
        ['y', false],
      ]),
    ).toast
    const { toast } = foldMerge(
      first,
      merged('丙，另有一条', [
        ['z', false],
        ['a', true],
      ]),
    )
    expect(toast).toEqual({ count: 4, spoken: '丙，另有一条', labels: ['行z', '行x', '行y'] })
  })
})
