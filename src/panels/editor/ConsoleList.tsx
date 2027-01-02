// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { RowButton } from './RowButton'
import type { ConsoleEntry } from './use-console'

/** 保存、放到图上、报错都记一条，新的在上。 */
export function ConsoleList({ entries, goto }: { entries: readonly ConsoleEntry[]; goto: (line: number) => void }) {
  const { t } = useLingui()
  useDisplayZone()
  return (
    <ol className="kc-editor-log" aria-label={t`控制台`}>
      {entries.map((entry, i) => (
        <li key={entries.length - i} data-level={entry.level}>
          <time>{formatTime(entry.at)}</time>
          {entry.line === undefined ? (
            <span>{entry.text}</span>
          ) : (
            <RowButton onClick={() => goto(entry.line!)}>{entry.text}</RowButton>
          )}
        </li>
      ))}
    </ol>
  )
}
