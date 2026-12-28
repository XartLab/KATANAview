// SPDX-License-Identifier: AGPL-3.0-only
import type { VoicePrefs } from '../../panels/kit/alerts/voice-prefs'
import type { Silence } from '../../connections/service/monitor'
import {
  codeOf,
  langOfVoice,
  leadOf,
  subjectOf,
  summary,
  tierOf,
  timeOf,
  type VoiceEvent,
  type VoiceLang,
} from '../../panels/kit/alerts/voice-text'
import { pickVoice, type SpeechEngine } from './speech'

// 语音播报器（#3048）：价格告警触发与 A 股异动进来，按设置过滤后念出来。整页只有一个，挂在提示音与系统通知的同一处
// （main.tsx 里 Web Locks 选出的那一个标签页，开几个标签页也只念一遍）。
// 参考 TSP（MIT，e86be45）frontend/src/lib/voiceBroadcast.ts 的 speakAlerts（2026-12-24 读）：一批合成一句、念着的时候新来的整批丢掉
// （「快行情下宁可漏念，不叠成噪音」）。我们不丢：念着的时候来的先排着，这一句念完把排着的合成一句「贵州茅台涨停，另有三条」，
// 并经 onMerged 交给提示，在提醒里列出这句合并了哪几条，没单独念的也看得到。
// 过滤的次序：开关 → 顶栏静音（勿扰，压过一切，同提示音）→ 档 → 本机服务的静默（运行中心「告警规则」里的静默，按事件码与对象匹配）。
// 页面隐藏时照念（盯盘用途：人在别的窗口，正是要听的时候），不看 document.hidden。

/**
 * 一句念多久还没听到结束就当它卡住了，取消、接着念下一句。Chrome 有时 end 事件不来（长句被引擎掐断时常见，社区报告，待核对），
 * 不设上限会让后面的全排着。上限按句长推：中文语速 1 时每秒约 4–5 个字（每字 200–250 ms），每字按 300 ms 留余量，再加 10 秒起步，按语速缩放。
 */
export const stuckAfterMs = (text: string, rate: number) => 10_000 + (text.length * 300) / Math.max(rate, 0.1)

/** 事件在不在静默里（同本机服务 alerts/router.ts 的 silenced：from ≤ 时刻 < to，事件码与对象没写就是都算）。纯函数。 */
export function silencedIds(events: readonly VoiceEvent[], silences: readonly Silence[]): Set<string> {
  return new Set(
    events
      .filter((event) =>
        silences.some(
          (silence) =>
            silence.from <= timeOf(event) &&
            timeOf(event) < silence.to &&
            (silence.code === undefined || silence.code === codeOf(event)) &&
            (silence.subject === undefined || silence.subject === subjectOf(event)),
        ),
      )
      .map((event) => event.id),
  )
}

/** 播报跟着的两个开关：语音播报开没开、顶栏静音了没有。 */
export type VoiceSwitches = { on: boolean; muted: boolean }

/**
 * 开关变了该做什么（纯函数，follow-voice.ts 照做）：开着时拉 A 股异动，关掉时停拉；关掉或打开顶栏静音时，停下正在念的那一句、
 * 清空排着的（静音是「现在别出声」：念到一半的也停，Codex 评审 #3051）。previous 是 null 时是刚开始。
 */
export function voiceSync(previous: VoiceSwitches | null, next: VoiceSwitches) {
  const wasOn = previous?.on === true
  const wasLoud = previous !== null && previous.on && !previous.muted
  return {
    startFeed: next.on && !wasOn,
    stopFeed: !next.on && wasOn,
    stopSpeech: wasLoud && (!next.on || next.muted),
  }
}

export type VoiceBroadcastDeps = {
  /** 浏览器的引擎；不支持是 null。 */
  engine: () => SpeechEngine | null
  /** 造一句（测试里换成假的）。 */
  utter: (text: string) => SpeechSynthesisUtterance
  prefs: () => VoicePrefs
  /** 顶栏静音（勿扰）。 */
  muted: () => boolean
  /** 这一页有没有过交互（自动播放限制）。 */
  unlocked: () => boolean
  /** 引擎拒了（not-allowed）：页面要再交互一次。 */
  relock?: () => void
  /** 界面语言：没选语音、浏览器也没有中文语音时按它念。 */
  uiLang: () => VoiceLang
  /** 哪些事件在静默里（返回事件 id）；读不到静默就当没有。 */
  silenced?: (events: readonly VoiceEvent[]) => Promise<ReadonlySet<string>>
  /** 一句合并了几条：lead 是念了短说法的那条，events 是这一句里的全部（含 lead）。 */
  onMerged?: (lead: VoiceEvent, events: readonly VoiceEvent[], text: string, lang: VoiceLang) => void
  /** 还没解锁就来了要念的事（每次锁着只报一次）。 */
  onLocked?: (events: readonly VoiceEvent[]) => void
  /** 念了一句（测试与提示用）。 */
  onSpoken?: (text: string, events: readonly VoiceEvent[]) => void
  setTimer?: (run: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}

export type VoiceBroadcaster = {
  /** 进来一批事件（同一时刻到的一批）。 */
  push(events: readonly VoiceEvent[]): Promise<void>
  /**
   * 试听：打断正在念的，按现在的语音、语速、音量念这一句；不看开关与档。onFinish：念完是 true；没念完是 false 加原因：
   * 引擎的错误码（SpeechSynthesisErrorEvent.error，如 not-allowed、synthesis-failed），被打断是 interrupted，卡住是 stuck。
   */
  preview(text: string, onFinish?: (ok: boolean, reason?: string) => void): boolean
  /** 停下、清空排着的（关掉开关时）。 */
  stop(): void
  /** 现在念的与排着的条数（测试用）。 */
  pending(): number
}

export function createVoiceBroadcaster(deps: VoiceBroadcastDeps): VoiceBroadcaster {
  const setTimer = deps.setTimer ?? ((run, ms) => setTimeout(run, ms))
  const clearTimer = deps.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>))
  let queue: VoiceEvent[] = []
  let speaking: { abandon: () => void } | null = null
  let lockedReported = false

  /** 按设置造一句：选定的语音（或「自动」挑的，speech.ts 的 autoVoice），句子的语言跟语音走；一个语音都没有时按界面语言。 */
  const prepare = (engine: SpeechEngine, prefs: VoicePrefs) => {
    const voice = pickVoice(engine.getVoices(), prefs.voice)
    const lang = voice ? langOfVoice(voice.lang) : deps.uiLang()
    return { voice, lang }
  }

  /** 念一句；speaking 在开口之前记上（引擎同步报错时 after 会马上跑，要能把它清掉）。 */
  const say = (
    engine: SpeechEngine,
    prefs: VoicePrefs,
    text: string,
    voice: SpeechSynthesisVoice | null,
    lang: VoiceLang,
    onFinish?: (ok: boolean, reason?: string) => void,
  ) => {
    const utterance = deps.utter(text)
    utterance.lang = voice?.lang ?? (lang === 'zh' ? 'zh-CN' : 'en-US')
    if (voice) utterance.voice = voice
    utterance.rate = prefs.rate
    utterance.volume = prefs.volume / 100
    let finished = false
    const timer = setTimer(
      () => {
        // 卡住了：取消，接着念排着的。
        if (finished) return
        engine.cancel()
        done(false, 'stuck')
      },
      stuckAfterMs(text, prefs.rate),
    )
    /** 这一句了结（只一次）：念完是 true，被打断、出错、卡住是 false 加原因。 */
    const finish = (ok: boolean, reason?: string) => {
      if (finished) return false
      finished = true
      clearTimer(timer)
      onFinish?.(ok, reason)
      return true
    }
    /** 念完或念不下去：接着念排着的。 */
    const done = (ok: boolean, reason?: string) => {
      if (!finish(ok, reason)) return
      if (speaking === handle) speaking = null
      flush()
    }
    /** 被试听打断、被关掉：不接着念（打断的人自己接着做）。 */
    const handle = { abandon: () => void finish(false, 'interrupted') }
    speaking = handle
    utterance.onend = () => done(true)
    utterance.onerror = (event) => {
      const reason = (event as SpeechSynthesisErrorEvent).error
      if (reason === 'not-allowed') deps.relock?.()
      done(false, reason)
    }
    engine.speak(utterance)
  }

  /** 打断正在念的（不接着念排着的）。 */
  const interrupt = (engine: SpeechEngine | null) => {
    const current = speaking
    speaking = null
    current?.abandon()
    engine?.cancel()
  }

  /** 念排着的：一条念整句，几条合成一句。念完（done）再看有没有新排进来的。 */
  function flush() {
    if (speaking || queue.length === 0) return
    const engine = deps.engine()
    const prefs = deps.prefs()
    if (!engine || !prefs.on || deps.muted()) {
      queue = []
      return
    }
    if (!deps.unlocked()) {
      if (!lockedReported) deps.onLocked?.(queue)
      lockedReported = true
      queue = []
      return
    }
    lockedReported = false
    const batch = queue
    queue = []
    const { voice, lang } = prepare(engine, prefs)
    const text = summary(batch, lang)
    if (batch.length > 1) deps.onMerged?.(leadOf(batch), batch, text, lang)
    deps.onSpoken?.(text, batch)
    say(engine, prefs, text, voice, lang)
  }

  return {
    async push(events) {
      const prefs = deps.prefs()
      if (!prefs.on || deps.muted() || !deps.engine()) return
      const wanted = events.filter((event) => prefs.tiers.includes(tierOf(event)))
      if (wanted.length === 0) return
      const quiet = deps.silenced ? await deps.silenced(wanted).catch(() => new Set<string>()) : new Set<string>()
      const kept = wanted.filter((event) => !quiet.has(event.id))
      if (kept.length === 0) return
      queue.push(...kept)
      flush()
    },
    preview(text, onFinish) {
      const engine = deps.engine()
      if (!engine) return false
      const prefs = deps.prefs()
      const { voice, lang } = prepare(engine, prefs)
      // 试听打断正在念的；排着的留着，试听完接着念。
      interrupt(engine)
      say(engine, prefs, text, voice, lang, onFinish)
      return true
    },
    stop() {
      queue = []
      interrupt(deps.engine())
    },
    pending: () => queue.length + (speaking ? 1 : 0),
  }
}
