// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useId, useState } from 'react'
import { PITCHES, playSound, soundOff, toggledSound } from '../../panels/kit/alerts/alert-sound'
import { textOf } from '../../i18n/text'
import { EVENT_SOUND_NAMES, eventSound, SOUND_EVENTS } from '../../panels/kit/alerts/sound-events'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import { Slider } from '../../ui/Slider'
import { Toggle } from '../../ui/Toggle'
import type { SettingsPageProps } from './settings-types'
import { VoiceSettings } from './VoiceSettings'

// 「设置 › 声音」（#99、#397）：提示音的总开关、音量与试听。照 ATAS 的声音设置（总开关）与 TradingView 的告警音量；
// 跟账户走，所有工作区和标签页共用。声音只是多一道提醒，关了也照样有提示框、行高亮。
// 原来是「菜单 › 声音」一个小对话框，现在是设置窗口的一页，内容与行为不变。设置项的 id 在 settings-pages.ts 的登记表里。
// 下面「按事件」（#744）照 ATAS Sound Settings 的逐事件开关与选音：每个事件一行，开关、选音、试听；事件表在 sound-events.ts，
// 等交易接入的订单事件不出行。总开关关着时事件行照样能改，只是不响（试听也不响）。
// 最后一组「语音播报」（#3048）在 VoiceSettings.tsx。
export function SoundSettingsPage({ controller, show }: SettingsPageProps) {
  const { i18n, t } = useLingui()
  const sound = useSelector(controller.store, (state) => state.prefs.sound)
  const events = useSelector(controller.store, (state) => state.prefs.soundEvents)
  // 拖音量时先只改显示，松手再存（每一步都存会让别的标签页跟着收一串存储事件）。
  const [dragging, setDragging] = useState<number | null>(null)
  const hint = useId()
  const off = soundOff(sound)
  const volume = dragging ?? sound.volume
  return (
    <div className="kc-settings-rows">
      {show('master') && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {t`提示音`}
            <small>
              {off
                ? t({ message: '关着：价格提醒、Smart Tape 提醒都不响，画面上的提示照旧', context: 'tooltip' })
                : t({ message: '价格提醒、Smart Tape 提醒触发时响', context: 'tooltip' })}
            </small>
          </span>
          <Toggle
            checked={!off}
            label={t`提示音`}
            onChange={(on) => {
              if (on === off) controller.setSound(toggledSound(sound))
            }}
          />
        </div>
      )}
      {show('volume') && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">{t`音量`}</span>
          <span className="kc-sound-volume">
            <Slider
              value={volume}
              min={0}
              max={100}
              label={t`音量`}
              onValue={setDragging}
              onCommit={(next) => {
                setDragging(null)
                controller.setSound({ volume: next })
              }}
            />
            <output className="kc-sound-value">{volume}%</output>
          </span>
        </div>
      )}
      {show('preview') && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {t`试听`}
            <small id={hint}>
              {off
                ? t({ message: '关着时不响', context: 'tooltip' })
                : t({ message: '按现在的音量', context: 'tooltip' })}
            </small>
          </span>
          <span className="kc-sound-tests">
            <Button size="sm" disabled={off} aria-describedby={hint} onClick={() => playSound('alert')}>
              {t`提醒`}
            </Button>
            <span className="kc-sound-group" aria-hidden="true">
              {t`轻提醒`}
            </span>
            {PITCHES.map(([pitch, name]) => (
              <Button
                key={pitch}
                size="sm"
                disabled={off}
                aria-label={t`轻提醒 · ${textOf(name)}`}
                aria-describedby={hint}
                onClick={() => playSound(`tick-${pitch}`)}
              >
                {textOf(name)}
              </Button>
            ))}
          </span>
        </div>
      )}
      {show('events') && (
        <section className="kc-sound-events" aria-label={t`按事件`}>
          <h4 className="kc-sound-events-title">{t`按事件`}</h4>
          {SOUND_EVENTS.filter((event) => !event.pending).map((event) => {
            const choice = events[event.id]
            const title = i18n._(event.title)
            return (
              <div key={event.id} className="kc-alert-row kc-sound-event" data-event={event.id}>
                <span className="kc-alert-label">
                  {title}
                  <small>{i18n._(event.hint)}</small>
                </span>
                <span className="kc-sound-event-controls">
                  <Select
                    label={t`${title}的声音`}
                    value={choice.sound}
                    width={180}
                    options={EVENT_SOUND_NAMES.filter(([id]) => id !== 'own' || event.own).map(
                      ([id, name]) => [id, i18n._(name)] as const,
                    )}
                    onValue={(next) => controller.setSoundEvent(event.id, { sound: next as typeof choice.sound })}
                  />
                  <Button
                    size="sm"
                    disabled={off || !choice.on}
                    aria-label={t`试听${title}`}
                    onClick={() => playSound(eventSound(event.id, choice))}
                  >
                    {t`试听`}
                  </Button>
                  <Toggle
                    checked={choice.on}
                    label={title}
                    onChange={(on) => controller.setSoundEvent(event.id, { on })}
                  />
                </span>
              </div>
            )
          })}
        </section>
      )}
      {show('voice') && <VoiceSettings controller={controller} />}
    </div>
  )
}
