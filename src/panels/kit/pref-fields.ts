// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelHost, Prefs } from './host'
import type { FieldSpec } from './types'

// 设置项里的全局设置（FieldBase.pref）：值不在面板配置里，在个人偏好里，所有面板共用。
// 每个 pref 怎么从偏好里读、怎么写回，登记在这里；设置窗画开关与「取消」时还原都按这张表。

type PrefKey = NonNullable<FieldSpec['pref']>
type PrefDef = { read: (prefs: Prefs) => boolean; write: (host: PanelHost, on: boolean) => void }

export const PREF_FIELDS: Readonly<Record<PrefKey, PrefDef>> = {
  oneTap: { read: (prefs) => prefs.oneTap, write: (host, on) => host.setOneTap(on) },
  alertOnlyActive: {
    read: (prefs) => prefs.alertPrefs.onlyActive,
    write: (host, on) => host.setAlertPrefs({ onlyActive: on }),
  },
  alertAutoHide: {
    read: (prefs) => prefs.alertPrefs.autoHide,
    write: (host, on) => host.setAlertPrefs({ autoHide: on }),
  },
}

export type PrefSnapshot = Partial<Record<PrefKey, boolean>>

/** 这个面板的设置里有哪些全局设置，现在各是什么值。 */
export function readPrefs(fields: readonly FieldSpec[], prefs: Prefs): PrefSnapshot {
  const out: PrefSnapshot = {}
  for (const field of fields) if (field.pref) out[field.pref] = PREF_FIELDS[field.pref].read(prefs)
  return out
}

/** 把全局设置改回 before；返回改了几项。 */
export function restorePrefs(host: PanelHost, before: PrefSnapshot, now: PrefSnapshot): number {
  let changed = 0
  for (const key of Object.keys(before) as PrefKey[]) {
    if (before[key] === now[key] || before[key] === undefined) continue
    PREF_FIELDS[key].write(host, before[key])
    changed += 1
  }
  return changed
}

/** 打开之后全局设置改了几项。 */
export const changedPrefs = (before: PrefSnapshot, now: PrefSnapshot): number =>
  (Object.keys(before) as PrefKey[]).filter((key) => before[key] !== now[key]).length
