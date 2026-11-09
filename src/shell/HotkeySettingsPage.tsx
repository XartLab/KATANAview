// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { HotkeyRecorder } from '@tanstack/hotkeys'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useEffectEvent, useState } from 'react'
import { isCustomized, keysOf } from '../hotkeys/bindings'
import { HOTKEY_SCOPES, type HotkeyId } from '../hotkeys/hotkey-table'
import { recordedHotkey } from '../hotkeys/match'
import { Button } from '../ui/Button'
import { Keys } from '../ui/Keys'
import { TextInput } from '../ui/TextInput'
import { hotkeyGroups, rejectHotkey } from './hotkey-settings-model'
import type { SettingsPageProps } from './settings-types'

// 「设置 › 快捷键」（#239，对齐表 ATAS X 11.18–11.24）：按分类列出快捷键表里的全部动作，能改键、清除、恢复默认，撞车时提示并不存。
// 分类照 ATAS X 的 Settings › Hot keys（出处待在 ATAS X 里核对）；改键的交互照 VS Code 的键盘快捷方式编辑器（点「改键」进入录键，
// 按下组合键即存，Esc 取消；2026-10-22 按 VS Code 文档 code.visualstudio.com/docs/configure/keybindings 的描述，待核对）。
// 录键用 @tanstack/hotkeys 的 HotkeyRecorder（按字符录，Backspace / Delete 清除）；录到的键改成表里的写法（recordedHotkey）再比撞车。
// 改过的键存进个人偏好，所有工作区共用，立刻生效（跟声音、时区一样）。设置项的 id 在 settings-pages.ts 的登记表里。

export function HotkeySettingsPage({ controller, show }: SettingsPageProps) {
  const { t } = useLingui()
  const bindings = useSelector(controller.store, (state) => state.prefs.hotkeys)
  const [query, setQuery] = useState('')
  const [recording, setRecording] = useState<HotkeyId | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const groups = hotkeyGroups(query, bindings)
  const customized = Object.keys(bindings).length

  const startRecording = (id: HotkeyId) => {
    setRecording(id)
    setMessage(null)
  }
  const record = useEffectEvent((id: HotkeyId, keys: string) => {
    controller.setHotkey(id, [keys])
    setRecording(null)
    setMessage(null)
  })
  const clear = useEffectEvent((id: HotkeyId) => {
    controller.setHotkey(id, [])
    setRecording(null)
  })
  const reject = useEffectEvent((text: string | undefined) => setMessage(text ?? null))
  const cancel = useEffectEvent(() => setRecording(null))
  const check = useEffectEvent((id: HotkeyId, keys: string) => rejectHotkey(id, keys, bindings))

  useEffect(() => {
    if (recording === null) return
    // validate 拿得到按键事件、onRecord 拿不到：在 validate 里改成表里的写法并记下，onRecord 存记下的那个。
    let accepted: string | null = null
    const recorder = new HotkeyRecorder({
      recordBy: 'key',
      validate: (hotkey, { event }) => {
        const keys = recordedHotkey(hotkey, event)
        const problem = check(recording, keys)
        if (problem !== null) return problem
        accepted = keys
        return true
      },
      onRecord: (hotkey) => record(recording, accepted ?? hotkey),
      onReject: (rejection) => reject(rejection.message),
      onClear: () => clear(recording),
      onCancel: () => cancel(),
    })
    recorder.start()
    return () => recorder.destroy()
  }, [recording])

  if (!show('list')) return null
  return (
    <div className="kc-tm kc-settings-rows kc-hk">
      <div className="kc-tm-new">
        <TextInput
          aria-label={t`搜索快捷键`}
          placeholder={t`搜索：动作名或键，如 截图、Alt+R`}
          value={query}
          autoComplete="off"
          onChange={(event) => setQuery(event.target.value)}
        />
        <Button size="sm" disabled={customized === 0} onClick={() => controller.resetHotkeys()}>
          {t`全部恢复默认`}
        </Button>
      </div>
      <div className="kc-tm-list" role="table" aria-label={t`快捷键`}>
        {groups.length === 0 && <p className="kc-tm-empty">{t`没有对得上的快捷键。`}</p>}
        {groups.map((group) => (
          <div key={group.category} role="rowgroup">
            <div className="k-label kc-tm-group" role="row">
              <span role="columnheader">{group.title}</span>
            </div>
            {group.defs.map((def) => {
              const id = def.id as HotkeyId
              const keys = keysOf(id, bindings)
              const changed = isCustomized(id, bindings)
              const active = recording === id
              return (
                <div
                  key={id}
                  role="row"
                  className={`kc-tm-row kc-hk-row${active ? ' is-current' : ''}`}
                  data-hotkey={id}
                >
                  <span role="rowheader" className="kc-hk-name">
                    <b>{def.name}</b>
                    <small>{HOTKEY_SCOPES[def.scope]}</small>
                    {changed && <small className="kc-hk-changed">{t`已改`}</small>}
                  </span>
                  <span role="cell" className="kc-hk-keys">
                    {active ? (
                      <span className={`kc-hk-prompt${message ? ' is-bad' : ''}`} role="alert">
                        {message ?? t`按下新的组合键（Esc 取消，Backspace 清除）`}
                      </span>
                    ) : keys.length > 0 ? (
                      keys.map((combo) => <Keys key={combo} combo={combo} />)
                    ) : (
                      <span className="kc-hk-none">{t({ message: '无', context: '没有快捷键' })}</span>
                    )}
                  </span>
                  <span role="cell" className="kc-tm-actions kc-hk-actions">
                    {active ? (
                      <Button size="sm" onClick={() => setRecording(null)}>
                        {t`取消`}
                      </Button>
                    ) : (
                      <Button size="sm" aria-label={t`改键：${def.name}`} onClick={() => startRecording(id)}>
                        {t`改键`}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      aria-label={t`清除：${def.name}`}
                      disabled={keys.length === 0}
                      onClick={() => {
                        controller.setHotkey(id, [])
                        setRecording(null)
                      }}
                    >
                      {t`清除`}
                    </Button>
                    <Button
                      size="sm"
                      aria-label={t`恢复默认：${def.name}`}
                      disabled={!changed}
                      onClick={() => controller.setHotkey(id, null)}
                    >
                      {t`恢复默认`}
                    </Button>
                  </span>
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
