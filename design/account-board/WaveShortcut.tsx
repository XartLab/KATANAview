// SPDX-License-Identifier: AGPL-3.0-only
// 2026-12-23 读取 XartLab/KatanaUI v0.8.0（MIT，见 LICENSE-katanaui）lib/patterns/shortcut-recorder.js。
import { Button, Field, FieldContent, FieldDescription, FieldGroup, ShortcutRecorder } from '@katana-ui/react'
import { useState } from 'react'
import { bindHotkey, isCustomized, keysOf, type HotkeyBindings } from '../../src/hotkeys/bindings'
import { HOTKEYS, type HotkeyId } from '../../src/hotkeys/hotkey-table'
import './wave-shortcut.css'

const chartActions = new Set<HotkeyId>([
  'chart.resetView',
  'chart.goToDate',
  'chart.type.candles',
  'chart.type.footprint',
])
const actions = HOTKEYS.filter((action) => chartActions.has(action.id))

export function WaveShortcut({ id }: { id: string }) {
  const [bindings, setBindings] = useState<HotkeyBindings>({})
  if (id !== 'next-shortcut') return null

  // 始终显式传入白板自己的绑定，避免读到工作台的个人偏好。
  const conflicts = Object.fromEntries(
    actions.flatMap((action) => keysOf(action.id, bindings).map((key) => [key, action.name])),
  )

  return (
    <FieldGroup className="wave-shortcut" onKeyDown={(event) => event.stopPropagation()}>
      <Field orientation="horizontal">
        <FieldContent>
          <strong>图表 · 仅在白板内试用</strong>
          <FieldDescription>点击键位后按新组合键，Esc 取消，退格清除。</FieldDescription>
        </FieldContent>
        <Button size="sm" disabled={Object.keys(bindings).length === 0} onClick={() => setBindings({})}>
          全部恢复默认
        </Button>
      </Field>
      {actions.map((action) => {
        const changed = isCustomized(action.id, bindings)
        const owner = changed && conflicts[action.keys[0]]
        return (
          <Field key={action.id} orientation="horizontal" aria-label={action.name}>
            <FieldContent>
              <span>{action.name}</span>
              {changed && (
                <FieldDescription>{owner ? `默认键已给「${owner}」` : `默认 ${action.keys[0]}`}</FieldDescription>
              )}
            </FieldContent>
            <ShortcutRecorder
              label={`改键：${action.name}`}
              value={keysOf(action.id, bindings)[0] ?? null}
              onValueChange={(key) => setBindings(bindHotkey(bindings, action.id, key ? [key] : []))}
              conflicts={conflicts}
              labels={{
                empty: '未绑定',
                recording: '请按键…',
                clear: `清除：${action.name}`,
                conflict: (name) => `已用于「${name}」`,
                needModifier: '请加上修饰键',
              }}
            />
            <Button
              size="sm"
              aria-label={`恢复默认：${action.name}`}
              disabled={!changed || Boolean(owner)}
              onClick={() => setBindings(bindHotkey(bindings, action.id, null))}
            >
              恢复默认
            </Button>
          </Field>
        )
      })}
    </FieldGroup>
  )
}
