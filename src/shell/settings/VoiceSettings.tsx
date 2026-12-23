// SPDX-License-Identifier: AGPL-3.0-only
import { Alert, AlertDescription, AlertTitle } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useId, useRef, useState, useSyncExternalStore } from 'react'
import { VOICE_RATE, VOICE_TIERS, type VoiceTier } from '../../panels/kit/alerts/voice-prefs'
import { langOfVoice, sentence, type VoiceEvent } from '../../panels/kit/alerts/voice-text'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { Select } from '../../ui/Select'
import { Slider } from '../../ui/Slider'
import { Toggle } from '../../ui/Toggle'
import { activeBroadcaster, createPageBroadcaster } from '../../workspace/follow/follow-voice'
import { speech } from '../../workspace/monitors/speech'
import type { ConsoleController } from '../../workspace/store'

// 「设置 › 声音 › 语音播报」（#3048）：开关、语音、语速、音量、念哪几档、试听。照 TSP（MIT，e86be45）frontend/src/pages/settings/System.tsx 的
// 「语音播报」一组（开关、语音音色、试听、语速，2026-12-24 读）；多了音量与按档选，不支持 / 没有中文语音 / 还不能出声时用行内提示写明原因和怎么办，
// 不像 TSP 那样只在下拉旁写一句「未检测到中文语音」。控件都是 KatanaUI 的件（经 src/ui 的适配层），没有自造的。
// 开关关着时下面几行照样能改、能试听（先听听再决定开不开），跟「按事件」那几行一样。

/** 试听念的句子：一条 A 股涨停的样子，让人听到代码逐位、价格读到元的读法。只是读法示例，不是行情。 */
const SAMPLE: VoiceEvent = {
  kind: 'cn',
  id: 'sample',
  at: 0,
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 示例里的 A 股简称：念法示例，不随界面语言翻（英文语音下按读法规则改念代码）
  facts: { kind: 'cn.limit_up', subject: '600519.XSHG', name: '贵州茅台', price: 1688.5 },
}

type Trial = { state: 'idle' | 'speaking' | 'done' } | { state: 'failed'; reason: string }

/** 下拉里「自动」那一项的值（Radix 的选项值不能是空串；存的时候换回空串）。 */
const AUTO = 'auto'

export function VoiceSettings({ controller }: { controller: ConsoleController }) {
  const { i18n, t } = useLingui()
  const prefs = useSelector(controller.store, (state) => state.prefs.voice)
  const muted = useSelector(controller.store, (state) => state.prefs.sound.muted)
  const status = useSyncExternalStore(speech.subscribe, speech.get, speech.get)
  // 拖滑块时先只改显示，松手再存（同提示音的音量）。
  const [rate, setRate] = useState<number | null>(null)
  const [volume, setVolume] = useState<number | null>(null)
  const [trial, setTrial] = useState<Trial>({ state: 'idle' })
  const own = useRef<ReturnType<typeof createPageBroadcaster> | null>(null)
  const hint = useId()

  const tierName: Record<VoiceTier, string> = {
    action: t({ message: '要处理', context: 'level' }),
    notice: t({ message: '请知悉', context: 'level' }),
    record: t({ message: '记录', context: 'level' }),
  }
  const tierHint: Record<VoiceTier, string> = {
    action: t({ message: '价格提醒', context: 'tooltip' }),
    notice: t({ message: '涨停、炸板、回封', context: 'tooltip' }),
    record: t({ message: '快速拉升、板块异动', context: 'tooltip' }),
  }

  const chosen = status.voices.find((voice) => voice.uri === prefs.voice)
  const auto = status.voices.find((voice) => voice.zh)
  const using = chosen ?? auto ?? null
  const lang = using ? langOfVoice(using.lang) : i18n.locale.startsWith('zh') ? 'zh' : 'en'
  const sample = sentence(SAMPLE, lang)
  const noChinese = status.supported && status.voices.length > 0 && !status.voices.some((voice) => voice.zh)
  const disabled = !status.supported

  /** 没念完的原因，按引擎的错误码说人话（码照写在括号里，查得到）。 */
  const failure = (reason: string) =>
    reason === 'interrupted' || reason === 'canceled'
      ? t({ message: '没念完：被打断了', context: 'tooltip' })
      : reason === 'not-allowed'
        ? t({ message: '浏览器不让出声：先在页面上点一下再试', context: 'tooltip' })
        : reason === 'stuck'
          ? t({ message: '没念完：语音引擎一直没回话', context: 'tooltip' })
          : t({ message: `系统的语音引擎没能出声（${reason || '?'}）`, context: 'tooltip' })

  const preview = () => {
    speech.markUnlocked()
    const broadcaster = activeBroadcaster() ?? (own.current ??= createPageBroadcaster(controller))
    setTrial({ state: 'speaking' })
    const started = broadcaster.preview(sample, (ok, reason) =>
      setTrial(ok ? { state: 'done' } : { state: 'failed', reason: reason ?? '' }),
    )
    if (!started) setTrial({ state: 'failed', reason: '' })
  }

  const voiceOptions: (readonly [string, string])[] = [
    [AUTO, auto ? t`自动（${auto.name}）` : t`自动（浏览器默认）`],
    ...status.voices.map((voice) => [voice.uri, `${voice.name} · ${voice.lang}`] as const),
  ]
  // 选过的语音这台电脑上没有了（换了电脑、浏览器更新）：留着它的名字并写明，不悄悄换成别的。
  if (prefs.voice && !chosen) voiceOptions.push([prefs.voice, t`已选的语音在这台电脑上没有（现在用自动）`])

  const shownRate = rate ?? Math.round(prefs.rate * 10)
  const shownVolume = volume ?? prefs.volume

  return (
    <section className="kc-sound-events kc-voice" aria-label={t`语音播报`}>
      <h4 className="kc-sound-events-title">{t`语音播报`}</h4>
      <div className="kc-alert-row">
        <span className="kc-alert-label">
          {t`用语音念提醒`}
          <small>
            {prefs.on
              ? t({
                  message: '价格提醒与 A 股异动来了用语音念出来；念着时来的合成一句「另有几条」',
                  context: 'tooltip',
                })
              : t({ message: '关着：提醒照常弹出与响提示音，只是不念', context: 'tooltip' })}
          </small>
        </span>
        <Toggle
          checked={prefs.on}
          disabled={disabled}
          label={t`用语音念提醒`}
          onChange={(on) => {
            speech.markUnlocked()
            controller.setVoice({ on })
          }}
        />
      </div>
      {!status.supported ? (
        <Alert tone="warn" role="note" className="kc-voice-note">
          <AlertTitle>{t`这个浏览器不能语音播报`}</AlertTitle>
          <AlertDescription>
            {t`它没有语音合成（speechSynthesis）。换用新版的 Chrome、Edge 或 Safari 打开 KATANA。`}
          </AlertDescription>
        </Alert>
      ) : (
        <>
          {prefs.on && !status.unlocked && (
            <Alert tone="warn" role="note" className="kc-voice-note">
              <AlertTitle>{t`还不能出声`}</AlertTitle>
              <AlertDescription>
                {t`浏览器要页面先被点过才让出声（自动播放限制）。在页面任意处点一下或按一个键就行；在那之前来的提醒不补念。`}
              </AlertDescription>
            </Alert>
          )}
          {prefs.on && muted && (
            <Alert tone="neutral" role="note" className="kc-voice-note">
              <AlertTitle>{t`顶栏静音开着`}</AlertTitle>
              <AlertDescription>{t`静音时语音播报也不念；在顶栏的喇叭上取消静音。`}</AlertDescription>
            </Alert>
          )}
          {status.voices.length === 0 && (
            <Alert tone="neutral" role="note" className="kc-voice-note">
              <AlertTitle>{t`还没有可用的语音`}</AlertTitle>
              <AlertDescription>
                {t`浏览器还没报来语音列表。一直是空的，说明系统里没装语音：Linux 要装 speech-dispatcher 一类的语音引擎；装好后重开浏览器。`}
              </AlertDescription>
            </Alert>
          )}
          {noChinese && (
            <Alert tone="neutral" role="note" className="kc-voice-note">
              <AlertTitle>{t`没有中文语音`}</AlertTitle>
              <AlertDescription>
                {t`系统里没装中文语音，现在念英文句子。要念中文：Windows 在「设置 › 时间和语言 › 语音」添加中文语音，macOS 在「系统设置 › 辅助功能 › 朗读内容」下载中文语音；装好后重开浏览器。`}
              </AlertDescription>
            </Alert>
          )}
        </>
      )}
      <div className="kc-alert-row">
        <span className="kc-alert-label">
          {t`语音`}
          <small>{t({ message: '中文的排在前面；句子的语言跟着语音走', context: 'tooltip' })}</small>
        </span>
        <Select
          label={t`语音`}
          value={prefs.voice || AUTO}
          width={240}
          disabled={disabled}
          options={voiceOptions}
          onValue={(voice) => controller.setVoice({ voice: voice === AUTO ? '' : voice })}
        />
      </div>
      <div className="kc-alert-row">
        <span className="kc-alert-label">{t`语速`}</span>
        <span className="kc-sound-volume">
          <Slider
            value={shownRate}
            min={VOICE_RATE.min * 10}
            max={VOICE_RATE.max * 10}
            label={t`语速`}
            disabled={disabled}
            onValue={setRate}
            onCommit={(next) => {
              setRate(null)
              controller.setVoice({ rate: next / 10 })
            }}
          />
          <output className="kc-sound-value">{(shownRate / 10).toFixed(1)}×</output>
        </span>
      </div>
      <div className="kc-alert-row">
        <span className="kc-alert-label">{t`音量`}</span>
        <span className="kc-sound-volume">
          <Slider
            value={shownVolume}
            min={0}
            max={100}
            label={t`语音的音量`}
            disabled={disabled}
            onValue={setVolume}
            onCommit={(next) => {
              setVolume(null)
              controller.setVoice({ volume: next })
            }}
          />
          <output className="kc-sound-value">{shownVolume}%</output>
        </span>
      </div>
      <div className="kc-alert-row kc-voice-tiers-row">
        <span className="kc-alert-label">
          {t`念哪几档`}
          <small>{t({ message: '没勾的只是不念，提示与收件箱照旧', context: 'tooltip' })}</small>
        </span>
        <span className="kc-voice-tiers" role="group" aria-label={t`念哪几档`}>
          {VOICE_TIERS.map((tier) => (
            <Checkbox
              key={tier}
              checked={prefs.tiers.includes(tier)}
              disabled={disabled}
              onChange={(on) =>
                controller.setVoice({
                  tiers: on ? [...prefs.tiers, tier] : prefs.tiers.filter((item) => item !== tier),
                })
              }
            >
              {tierName[tier]}
              <small className="kc-voice-tier-hint">{tierHint[tier]}</small>
            </Checkbox>
          ))}
        </span>
      </div>
      <div className="kc-alert-row">
        <span className="kc-alert-label">
          {t`试听`}
          <small id={hint}>
            {trial.state === 'speaking'
              ? t({ message: '正在念…', context: 'tooltip' })
              : trial.state === 'done'
                ? t({ message: '念完了。没听到：看系统音量与上面的音量', context: 'tooltip' })
                : trial.state === 'failed'
                  ? failure(trial.reason)
                  : t({ message: '按现在的语音、语速、音量念一句', context: 'tooltip' })}
          </small>
        </span>
        <Button size="sm" disabled={disabled} aria-describedby={`${hint} ${hint}-sample`} onClick={preview}>
          {trial.state === 'speaking' ? t`再念一遍` : t`试听`}
        </Button>
      </div>
      <p className="kc-voice-sample" id={`${hint}-sample`}>
        {t`会念：`}
        <q lang={lang === 'zh' ? 'zh-CN' : 'en'}>{sample}</q>
      </p>
    </section>
  )
}
