// SPDX-License-Identifier: AGPL-3.0-only
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useRef, useState } from 'react'
import { previewSounds, soundOff } from '../../panels/kit/alerts/alert-sound'
import { textOf } from '../../i18n/text'
import {
  importMySound,
  MAX_SOUND_SECONDS,
  measureBuffer,
  mySounds,
  type ImportFailure,
} from '../../panels/kit/alerts/my-sounds'
import { clipMissing, loadClip, myClip } from '../../panels/kit/alerts/sound-clips'
import {
  CLASSIC_SOUND_NAMES,
  eventSound,
  SOUND_EVENTS,
  type EventSound,
  type SoundEvent,
} from '../../panels/kit/alerts/sound-events'
import { soundOptions } from './sound-options'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import { Toggle } from '../../ui/Toggle'
import type { ConsoleController } from '../../workspace/store'

// 「设置 › 声音 › 按事件」（#744，选套与自己的音频是用户 2026-12-28 定的）：每个事件一行，试听、选音、开关。
// 选音默认「跟随套装」，可以单独换成别的套里这个事件的声音或自己的音频；换了立刻放一遍。单独换过的行，下拉里的字换成强调色。
// 事件表在 sound-events.ts，照 ATAS 分提醒、订单、连接三组。总开关关着时照样能改，只是不响。

const GROUPS: readonly (readonly [SoundEvent['group'], MessageDescriptor])[] = [
  ['alert', msg`提醒`],
  ['order', msg`订单`],
  ['connection', msg`连接`],
]

const IMPORT_ERRORS: Record<Exclude<ImportFailure['reason'], 'tooLong'>, MessageDescriptor> = {
  tooBig: msg`超过 1 MB，没有导入`,
  unreadable: msg`解不开这个文件，没有导入`,
  silent: msg`声音太小，几乎听不见，没有导入`,
  store: msg`本机存不下，没有导入`,
}

export function SoundEventRows({ controller }: { controller: ConsoleController }) {
  const { i18n, t } = useLingui()
  const sound = useSelector(controller.store, (state) => state.prefs.sound)
  const events = useSelector(controller.store, (state) => state.prefs.soundEvents)
  const picker = useRef<HTMLInputElement>(null)
  const picking = useRef<SoundEvent | null>(null)
  const [error, setError] = useState<{ id: string; text: string } | null>(null)
  // 读过自己的音频才知道这台电脑上有没有；读完重画一次。
  const [, setChecked] = useState(0)
  const off = soundOff(sound)
  const overridden = SOUND_EVENTS.some((event) => events[event.id].sound !== 'follow')

  useEffect(() => {
    for (const { id } of SOUND_EVENTS) {
      const file = events[id].file
      if (file) void loadClip(myClip(id, file.rev)).then(() => setChecked((count) => count + 1))
    }
  }, [events])

  const preview = (event: SoundEvent) => {
    const { prefs } = controller.store.state
    void previewSounds([eventSound(event.id, prefs.soundEvents[event.id], prefs.sound.set)])
  }
  const choose = (event: SoundEvent, next: EventSound) => {
    controller.setSoundEvent(event.id, { sound: next })
    preview(event)
  }

  const importFile = async (event: SoundEvent, file: File) => {
    setError(null)
    // 响度对齐同一事件的内置声音：经典套是现合成的，拿默认套的录音比。
    const set = sound.set === 'classic' ? 'wood' : sound.set
    const reference = await loadClip(`${set}-${event.file}`)
    const result = await importMySound(event.id, file, reference && measureBuffer(reference.buffer))
    if (!result.ok) {
      const seconds = result.reason === 'tooLong' ? result.seconds.toFixed(1) : ''
      const text =
        result.reason === 'tooLong'
          ? t`这段 ${seconds} 秒，超过 ${MAX_SOUND_SECONDS} 秒，没有导入`
          : i18n._(IMPORT_ERRORS[result.reason])
      setError({ id: event.id, text })
      return
    }
    controller.setSoundEvent(event.id, { sound: 'mine', file: { name: file.name, rev: result.rev } })
    preview(event)
  }

  const removeFile = async (event: SoundEvent) => {
    setError(null)
    try {
      await mySounds.remove(event.id)
    } catch {
      setError({ id: event.id, text: t`本机存储写不进去，没有删掉` })
      return
    }
    const { sound: current } = controller.store.state.prefs.soundEvents[event.id]
    controller.setSoundEvent(event.id, { file: undefined, ...(current === 'mine' && { sound: 'follow' }) })
    if (current === 'mine') preview(event)
  }

  return (
    <section className="kc-sound-events" aria-label={t`按事件`}>
      <input
        ref={picker}
        type="file"
        hidden
        accept=".mp3,.wav,.ogg,.m4a"
        data-testid="my-sound-file"
        onChange={(change) => {
          const file = change.target.files?.[0]
          const event = picking.current
          change.target.value = ''
          if (file && event) void importFile(event, file)
        }}
      />
      {GROUPS.map(([group, name], index) => (
        <div key={group} role="group" aria-label={textOf(name)}>
          <div className="kc-sound-events-head">
            <h4 className="kc-sound-events-title">{textOf(name)}</h4>
            {index === 0 && overridden && (
              <Button size="sm" onClick={() => controller.followSoundSet()}>
                {t`全部跟随套装`}
              </Button>
            )}
          </div>
          {SOUND_EVENTS.filter((event) => event.group === group).map((event) => {
            const choice = events[event.id]
            const title = i18n._(event.title)
            const legacy = CLASSIC_SOUND_NAMES.find(([id]) => id === choice.sound)
            const options: [string, string][] = [['follow', t`跟随套装`], ...soundOptions(choice.file)]
            if (legacy) {
              const name = i18n._(legacy[1])
              options.push([legacy[0], t`经典 · ${name}`])
            }
            const missing = choice.sound === 'mine' && choice.file && clipMissing(myClip(event.id, choice.file.rev))
            options.push(['pick', t`我的音频…`])
            if (choice.file) options.push(['remove', t`删掉我的音频`])
            return (
              <div
                key={event.id}
                className={`kc-alert-row kc-sound-event${choice.sound === 'follow' ? '' : ' is-own'}`}
                data-event={event.id}
              >
                <span className="kc-alert-label">
                  {title}
                  <small>{i18n._(event.hint)}</small>
                  {missing && <small className="kc-sound-error">{t`音频不在这台电脑上`}</small>}
                  {error?.id === event.id && (
                    <small className="kc-sound-error" role="alert">
                      {error.text}
                    </small>
                  )}
                </span>
                <span className="kc-sound-event-controls">
                  <Button
                    size="sm"
                    disabled={off || !choice.on}
                    aria-label={t`试听${title}`}
                    onClick={() => preview(event)}
                  >
                    {t`试听`}
                  </Button>
                  <Select
                    label={t`${title}的声音`}
                    value={choice.sound}
                    width={160}
                    options={options}
                    onValue={(next) => {
                      if (next === 'pick') {
                        picking.current = event
                        picker.current?.click()
                      } else if (next === 'remove') void removeFile(event)
                      else choose(event, next as EventSound)
                    }}
                  />
                  <Toggle
                    checked={choice.on}
                    label={title}
                    onChange={(on) => controller.setSoundEvent(event.id, { on })}
                  />
                </span>
              </div>
            )
          })}
        </div>
      ))}
    </section>
  )
}
