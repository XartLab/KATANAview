// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { Trans, useLingui } from '@lingui/react/macro'
import { Fragment, useState } from 'react'
import { formatDate, formatHourMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { providerName } from '../kit/symbol/provider-name'
import type { BasisEntry } from './chat-items'

// 回答尾注的「数据口径」一行（#2773，TSP H07）：固定合规行下面，按这一轮实际调用过的数据集工具（datasets_read、datasets_lookup）写，
// 数据集编号、来源、数据时刻；取不到时刻的写明。界面按调用记录写，不靠模型（TSP 是写在系统提示里让模型自己交代口径，prompt.py:63）。
// 样子跟合规行同一档：一行小字、同一个前景色。同一来源、同一时刻的几个数据集并成一组写一次「（来源，时刻）」，
// 按品种查遍一次读到十几张表时不把同一个来源和时刻重复十几遍。多于 SHOWN 个数据集折叠成「等 N 个」，点开看全部（不悄悄截断）。

/** 折叠前露几个数据集：三个在常见宽度下一行放得下（窄格会折行），再多就是一堵墙。体验值，没有出处，待定（随 #2385 一起看）。 */
const SHOWN = 3

type Group = { key: string; ids: string[]; entry: BasisEntry }

/** 按来源、时刻（取不到的按原因）并组，组的次序与组内次序都按第一次出现。 */
function groupsOf(entries: readonly BasisEntry[]): Group[] {
  const groups = new Map<string, Group>()
  for (const entry of entries) {
    const key = `${entry.provider}|${entry.asOf}|${entry.missing}`
    const group = groups.get(key)
    if (group) group.ids.push(entry.dataset)
    else groups.set(key, { key, ids: [entry.dataset], entry })
  }
  return [...groups.values()]
}

export function DataBasis({ entries }: { entries: readonly BasisEntry[] }) {
  const { t, i18n } = useLingui()
  const zone = useDisplayZone()
  const [open, setOpen] = useState(false)
  if (entries.length === 0) return null
  const visible = open ? entries : entries.slice(0, SHOWN)
  const more = entries.length - visible.length
  const list = t({ message: '、', context: '清单分隔符' })
  const meta = ({ provider, asOf, missing }: BasisEntry) => {
    const when =
      asOf !== null
        ? `${formatDate(asOf, zone)} ${formatHourMinute(asOf, zone)}`
        : missing === 'failed'
          ? t`没取到，无数据时刻`
          : t`数据时刻读不出`
    const name = provider ? providerName(i18n, provider) : null
    return name ? t`（${name}，${when}）` : t`（${when}）`
  }
  return (
    <p className="kc-chat-basis">
      <span className="kc-chat-basis-label">
        <Trans>数据口径</Trans>
      </span>
      <span className="kc-chat-basis-list">
        {groupsOf(visible).map((group, index, groups) => (
          <span key={group.key} className="kc-chat-basis-group">
            {group.ids.slice(0, -1).map((id) => (
              <Fragment key={id}>
                <code>{id}</code>
                {list}
              </Fragment>
            ))}
            {/* 最后一个编号、「（来源，时刻）」与组间分隔连成不断开的一段：折行只发生在编号之间，
                括号不会落到行首（全角括号自带的左空白在行首像多缩进一格），也不会在括号前断成两半。 */}
            <span className="kc-chat-basis-tail">
              <code>{group.ids.at(-1)}</code>
              <span className={group.entry.asOf === null ? 'kc-chat-basis-meta is-missing' : 'kc-chat-basis-meta'}>
                {meta(group.entry)}
              </span>
              {index < groups.length - 1 && t({ message: '；', context: '分组的分隔符' })}
            </span>
          </span>
        ))}
        {/* 跟前面隔一个空格（不用外边距）：折到行首时空格被吃掉，按钮跟悬挂缩进对齐。 */}
        {entries.length > SHOWN && ' '}
        {entries.length > SHOWN && (
          <Button variant="link" className="kc-chat-basis-more" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? t`收起` : t`等 ${more} 个`}
          </Button>
        )}
      </span>
    </p>
  )
}
