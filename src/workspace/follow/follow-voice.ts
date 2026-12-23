// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertTrigger } from '@katanaview/alerts'
import { pricePrecision } from '@katanaview/market/rules'
import type { Instrument } from '@katanaview/market/instruments'
import type { InboxEntry } from '../../connections/agent/inbox'
import { openSourceIds } from '../../connections/connect/connection'
import { monitorClient } from '../../connections/service/monitor'
import { liveSourceFor } from '../../connections/sources/sources'
import { i18n } from '../../i18n/i18n'
import { label, type VoiceEvent } from '../../panels/kit/alerts/voice-text'
import { followCnWatchFeed } from '../monitors/cn-watch-feed'
import { speech } from '../monitors/speech'
import {
  createVoiceBroadcaster,
  silencedIds,
  voiceSync,
  type VoiceBroadcaster,
  type VoiceSwitches,
} from '../monitors/voice-broadcast'
import { announceVoice } from '../monitors/voice-notice'
import type { ConsoleController } from '../store'

// 语音播报接到页面上（#3048）：main.tsx 在提示音与系统通知的同一处（Web Locks 选出的那一个标签页）调 followVoice，
// 价格告警的新触发由那里的 alertMirror.onFired 交进来（fired），A 股异动由这里起的收件箱轮询（cn-watch-feed.ts）交进来，
// 两路进同一个播报器。播报开着才拉异动；名字与价格位数按品种目录取（取不到就念代码、股票按 2 位）。

/** 等品种目录多久：取不到也要念，不能为了念名字把告警压住。起步值，本机目录一般是缓存命中、几十毫秒。 */
const LOOKUP_MS = 1_500

type Host = Pick<ConsoleController, 'store'>

export type FollowVoice = {
  /** 价格告警的新触发（main.tsx 的 alertMirror.onFired 交进来）。 */
  fired(triggers: readonly AlertTrigger[]): void
  /** 设置页的试听用同一个播报器。 */
  broadcaster: VoiceBroadcaster
  stop(): void
}

/** 当前这一个（锁在这个标签页时有）：设置页的试听找它；没有（锁在别的标签页）就自己建一个只用来试听的。 */
let current: VoiceBroadcaster | null = null
export const activeBroadcaster = () => current

export function createPageBroadcaster(controller: Host): VoiceBroadcaster {
  return createVoiceBroadcaster({
    engine: () => (speech.get().supported ? window.speechSynthesis : null),
    utter: (text) => new SpeechSynthesisUtterance(text),
    prefs: () => controller.store.state.prefs.voice,
    muted: () => controller.store.state.prefs.sound.muted,
    unlocked: () => speech.get().unlocked,
    relock: () => speech.relock(),
    uiLang: () => (i18n.locale.startsWith('zh') ? 'zh' : 'en'),
    silenced: async (events) => {
      const view = await monitorClient.view()
      return view ? silencedIds(events, view.alerts.silences) : new Set()
    },
    onMerged: (lead, events, text, lang) =>
      announceVoice({
        kind: 'merged',
        spoken: text,
        // 价格告警有自己的弹出提示（AlertToasts 按触发记录 id 认）；A 股异动只进收件箱，没有。
        items: [lead, ...events.filter((event) => event !== lead)].map((event) => ({
          id: event.id,
          own: event.kind === 'alert',
          label: label(event, lang),
        })),
      }),
    onLocked: (events) => announceVoice({ kind: 'locked', count: events.length }),
  })
}

export function followVoice(controller: Host): FollowVoice {
  const broadcaster = createPageBroadcaster(controller)
  current = broadcaster
  const directory = new Map<string, Promise<Instrument | null>>()
  /** 品种目录里的这一只（名字、价格位数）；等不到就当没有。 */
  const lookup = (symbol: string): Promise<Instrument | null> => {
    const known = directory.get(symbol)
    if (known) return known
    const connections = openSourceIds(controller.store.state.prefs.connections)
    const source = liveSourceFor(symbol, connections)
    const found: Promise<Instrument | null> = source
      ? source
          .directory()
          .then(({ instruments }) => instruments.find((item) => item.ref === symbol) ?? null)
          .catch(() => null)
      : Promise.resolve(null)
    const bounded = Promise.race([found, new Promise<null>((resolve) => setTimeout(() => resolve(null), LOOKUP_MS))])
    // 只记住真找到的：这次超时了下次还能再取。
    void found.then((item) => {
      if (item) directory.set(symbol, Promise.resolve(item))
    })
    return bounded
  }
  const decimalsOf = (item: Instrument | null) => (item ? pricePrecision(item) : undefined)

  const push = (events: Promise<VoiceEvent>[]) => void Promise.all(events).then((list) => broadcaster.push(list))

  const fired = (triggers: readonly AlertTrigger[]) => {
    if (!controller.store.state.prefs.voice.on || triggers.length === 0) return
    push(
      triggers.map(async (trigger): Promise<VoiceEvent> => {
        const item = await lookup(trigger.symbol)
        return { kind: 'alert', id: trigger.id, trigger, name: item?.name, decimals: decimalsOf(item) }
      }),
    )
  }
  const cn = (entries: readonly InboxEntry[]) =>
    push(
      entries.map(async (entry): Promise<VoiceEvent> => {
        const facts = entry.facts!
        const item = facts.price === undefined ? null : await lookup(facts.subject)
        return { kind: 'cn', id: entry.id, facts, at: entry.ts, decimals: decimalsOf(item) }
      }),
    )

  // 开着才拉异动；关掉时停拉、停念；打开顶栏静音时停下正在念的、清空排着的（取舍在 voiceSync）。
  let stopFeed: (() => void) | null = null
  let last: VoiceSwitches | null = null
  const sync = () => {
    const { voice, sound } = controller.store.state.prefs
    const next = { on: voice.on, muted: sound.muted }
    const step = voiceSync(last, next)
    last = next
    if (step.startFeed) stopFeed = followCnWatchFeed(cn)
    if (step.stopFeed) {
      stopFeed?.()
      stopFeed = null
    }
    if (step.stopSpeech) broadcaster.stop()
  }
  sync()
  const subscription = controller.store.subscribe(sync)
  return {
    fired,
    broadcaster,
    stop() {
      subscription.unsubscribe()
      stopFeed?.()
      broadcaster.stop()
      if (current === broadcaster) current = null
    },
  }
}
