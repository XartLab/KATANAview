// SPDX-License-Identifier: AGPL-3.0-only
import { useContext } from 'react'
import { useLingui } from '@lingui/react/macro'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { snappy } from '@katana-ui/react/motion'
import { TodayTasksContext, openTodayTask } from '../kit/today-view'
import type { PanelContext } from '../kit/types'
import { usePanelHost } from '../kit/host'
import { todayStyle } from '../ledger-tables/TodayContext'

export function TodayTasks({ ctx }: { ctx: PanelContext }) {
  const tasks = useContext(TodayTasksContext)
  const host = usePanelHost()
  const { t } = useLingui()
  const reduced = useReducedMotion()
  if (!tasks) return null
  const { items, ready, handover } = tasks
  return (
    <div className="kc-today kc-today-tasks" style={todayStyle(ctx)}>
      {!items.some((item) => !item.recovered) && (
        <span>
          {!ready ? t`正在核对待办` : handover.allKnown ? t`目前没有要处理的事` : t`待办没有读全，请检查连接`}
        </span>
      )}
      <AnimatePresence initial={false}>
        {items.map((row) => (
          <motion.button
            key={row.id}
            initial={reduced ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={reduced ? undefined : { opacity: 0 }}
            transition={snappy}
            layout={reduced ? false : 'position'}
            className="kc-today-line"
            data-recovered={row.recovered}
            onClick={() => openTodayTask(row, ctx, tasks.openPending, host)}
          >
            <strong>{row.text}</strong>
            <small>{row.detail}</small>
            <span>{row.action}</span>
          </motion.button>
        ))}
      </AnimatePresence>
    </div>
  )
}
