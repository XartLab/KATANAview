// SPDX-License-Identifier: AGPL-3.0-only

// 浏览器的语音合成（speechSynthesis）在这一页的状态（#3048）：支不支持、有哪些语音、能不能出声（自动播放限制）。
// 设置页读它写原因，播报器（voice-broadcast.ts）经它取引擎与语音。整页一份。
// 参考 TSP（MIT，e86be45）frontend/src/lib/voiceBroadcast.ts 的 activateVoice / listZhVoices / resolveVoice（2026-12-24 读）：
// 第一次交互时念一句空的解锁、getVoices 第一次可能是空的要等 voiceschanged、默认挑中文语音。它只在设置页的开关与试听上解锁，
// 用户不进设置页、直接刷新页面后就一直不响；我们在页面上任意一次点击或按键时解锁，并把「还没解锁」写在设置里。

/** 播报器要的那几样（测试里换成假的）。 */
export type SpeechEngine = {
  speak(utterance: SpeechSynthesisUtterance): void
  cancel(): void
  getVoices(): SpeechSynthesisVoice[]
}

/** default：浏览器标的默认语音（SpeechSynthesisVoice.default）。 */
export type VoiceOption = { uri: string; name: string; lang: string; zh: boolean; default: boolean; order: number }

export type SpeechStatus = {
  /** 浏览器有没有 speechSynthesis。 */
  supported: boolean
  /** 这一页有过点击或按键（浏览器的自动播放限制：之前 speak 会被拒，Chrome 报 not-allowed）。 */
  unlocked: boolean
  /** 语音列表：中文的在前，其余按语言、名字排。 */
  voices: readonly VoiceOption[]
}

const isZh = (lang: string) => /^(zh|cmn|yue)\b/i.test(lang)

/** 语音排序：中文在前（zh-CN 最前），再按语言、名字。纯函数，设置页的下拉与「自动」的挑法共用。 */
type VoiceLike = Pick<SpeechSynthesisVoice, 'voiceURI' | 'name' | 'lang'> & { default?: boolean }

export function sortVoices(voices: readonly VoiceLike[]): VoiceOption[] {
  const rank = (lang: string) => (/^zh-CN$/i.test(lang) ? 0 : isZh(lang) ? 1 : 2)
  return voices
    .map((voice, order) => ({
      order,
      uri: voice.voiceURI,
      name: voice.name,
      lang: voice.lang,
      zh: isZh(voice.lang),
      default: voice.default === true,
    }))
    .sort((a, b) => rank(a.lang) - rank(b.lang) || a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name))
}

/**
 * 「自动」挑哪个：第一个中文语音；没有中文的，用浏览器标的默认语音，没标默认就是列表第一个（浏览器不给 voice 时也是念它，
 * 句子的语言要跟它走，不然英文语音会去念中文句子：Codex 评审 #3051）。列表空的是 undefined（交给浏览器，句子按界面语言）。
 */
export function autoVoice(options: readonly VoiceOption[]): VoiceOption | undefined {
  const first = [...options].sort((a, b) => a.order - b.order)[0]
  return options.find((voice) => voice.zh) ?? options.find((voice) => voice.default) ?? first
}

/**
 * 用哪个语音：选定的还在就用它；选的是「自动」或选的那个没了（换了电脑、浏览器更新），照 autoVoice 挑；列表空的是 null。
 * 跟 TSP 的 resolveVoice 一样先认手选的，不同在于它偏好名字带 Google 的 zh-CN（Chrome 的在线语音）；我们只按语言排，不按厂商。
 */
export function pickVoice<T extends VoiceLike>(voices: readonly T[], wanted: string): T | null {
  const chosen = wanted ? voices.find((voice) => voice.voiceURI === wanted) : undefined
  if (chosen) return chosen
  const auto = autoVoice(sortVoices(voices))
  return voices.find((voice) => voice.voiceURI === auto?.uri) ?? null
}

type Listener = () => void

function createSpeech() {
  const listeners = new Set<Listener>()
  const engine = (): (SpeechEngine & Partial<EventTarget>) | null =>
    typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null
  /** 浏览器记的「这一页有没有过交互」（Chrome、Safari 有 navigator.userActivation；没有的当没交互过，等第一次点击）。 */
  const active = () =>
    typeof navigator !== 'undefined' &&
    (navigator as { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive === true
  let status: SpeechStatus = {
    supported: engine() !== null,
    unlocked: active(),
    voices: [],
  }
  const set = (patch: Partial<SpeechStatus>) => {
    status = { ...status, ...patch }
    for (const listener of listeners) listener()
  }
  let started = false
  let armed = false
  /** 没解锁时等下一次点击或按键。 */
  const arm = () => {
    const synth = engine()
    if (armed || status.unlocked || !synth || typeof window === 'undefined') return
    armed = true
    const unlock = () => {
      window.removeEventListener('pointerdown', unlock, true)
      window.removeEventListener('keydown', unlock, true)
      armed = false
      // Safari 要在用户手势里念过一次才放行：念一句空的、音量 0（同 TSP 的 activateVoice）。
      try {
        const primer = new SpeechSynthesisUtterance('')
        primer.volume = 0
        synth.speak(primer)
      } catch {
        /* 念不了也照样记下有过交互 */
      }
      set({ unlocked: true })
    }
    window.addEventListener('pointerdown', unlock, true)
    window.addEventListener('keydown', unlock, true)
  }
  /** 第一次有人要状态时才挂监听（单测、服务端渲染不碰 window）。 */
  const start = () => {
    if (started || typeof window === 'undefined') return
    started = true
    const synth = engine()
    if (!synth) return
    const readVoices = () => set({ voices: sortVoices(synth.getVoices()) })
    readVoices()
    // 语音列表是异步来的（Chrome 的在线语音比本地的晚到）：来了再读一遍。
    synth.addEventListener?.('voiceschanged', readVoices)
    arm()
  }
  return {
    engine,
    get: (): SpeechStatus => {
      start()
      return status
    },
    subscribe(listener: Listener): () => void {
      start()
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    /** 引擎说「不让念」（not-allowed）时记回没解锁：设置页照实写。 */
    relock() {
      if (status.unlocked) set({ unlocked: false })
      arm()
    },
    /** 设置页的按钮被点了：这本身就是一次交互。 */
    markUnlocked() {
      if (!status.unlocked) set({ unlocked: true })
    },
  }
}

export const speech = createSpeech()
