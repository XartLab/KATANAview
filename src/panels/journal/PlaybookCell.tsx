// SPDX-License-Identifier: AGPL-3.0-only
import { Select } from '../../ui/Select'
import type { Playbook } from '../../ledger/types'

// 日志里剧本那一格：下拉里选一个剧本（或不挂），选了就存（trade.annotate）。

const NONE = '__none'

export const playbookLabel = (playbook: Pick<Playbook, 'icon' | 'name'>): string =>
  `${playbook.icon ? `${playbook.icon} ` : ''}${playbook.name}`

export function PlaybookCell({
  value,
  playbooks,
  onPick,
  label,
}: {
  value: string | null
  playbooks: readonly Playbook[]
  onPick: (playbookId: string | null) => void
  label: string
}) {
  const options: (readonly [string, string])[] = [
    [NONE, '—'],
    ...playbooks.map((p) => [p.id, playbookLabel(p)] as const),
  ]
  // 指着已经不存在的剧本（别处删了又还没同步）：显示成没有
  const current = value !== null && playbooks.some((p) => p.id === value) ? value : NONE
  return (
    <Select
      width={132}
      value={current}
      options={options}
      label={label}
      onValue={(next) => onPick(next === NONE ? null : next)}
    />
  )
}
