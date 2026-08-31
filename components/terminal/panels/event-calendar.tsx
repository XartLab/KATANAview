'use client'

/**
 * 财经日历面板（移植自 OpenTerminalUI: market/EventCalendar）—— 市场级，不绑定标的（symbol-free）
 *
 * PanelType: 'events'
 * PANEL_META 建议: events: { label: '财经日历', icon: 'calendar_month', w: 4, h: 12, minW: 3, minH: 8 }
 * COMMAND_PANELS 建议: CAL: 'events'
 * 分类: 行情
 * （集成者据此在 dashboard.tsx 注册表接线）
 */

import { useMemo, useState } from 'react'
import {
  generateEventCalendar,
  type CalendarEvent,
  type EventCategory,
} from '@/lib/fundamentals-data'
import { PanelShell } from '../panel-shell'
import styles from './event-calendar.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

type FilterKey = 'all' | EventCategory

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: '财报', label: '财报' },
  { key: '除息', label: '除息' },
  { key: '宏观数据', label: '宏观数据' },
  { key: '央行', label: '央行' },
]

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

// 固定基准日期解析，无 Date.now（数据本身已由固定 REFERENCE_TODAY 生成）
function dateLabel(date: string): { md: string; weekday: string } {
  const d = new Date(`${date}T00:00:00Z`)
  return {
    md: date.slice(5), // MM-DD
    weekday: WEEKDAYS[d.getUTCDay()],
  }
}

type DayGroup = { date: string; events: CalendarEvent[] }

function groupByDate(events: CalendarEvent[]): DayGroup[] {
  const groups: DayGroup[] = []
  for (const evt of events) {
    const last = groups[groups.length - 1]
    if (last && last.date === evt.date) last.events.push(evt)
    else groups.push({ date: evt.date, events: [evt] })
  }
  return groups
}

const IMPORTANCE_LABEL: Record<CalendarEvent['importance'], string> = {
  high: '高',
  medium: '中',
  low: '低',
}

export function EventCalendarPanel({ onClose }: { onClose?: () => void }) {
  const [filter, setFilter] = useState<FilterKey>('all')
  const events = useMemo(() => generateEventCalendar(), [])

  const groups = useMemo(() => {
    const filtered = filter === 'all' ? events : events.filter((e: CalendarEvent) => e.category === filter)
    return groupByDate(filtered)
  }, [events, filter])

  return (
    <PanelShell
      icon="calendar_month"
      title="财经日历 CAL"
      hint="未来三周"
      onClose={onClose}
      bodyClassName="chart-body"
    >
      <div className={`${styles.tabRow} no-drag`}>
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            className={`chip-btn md-typescale-label-medium ${filter === f.key ? 'chip-active' : ''}`}
            onClick={() => setFilter(f.key)}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className={styles.scroll}>
        {groups.length === 0 && (
          <div className={`${styles.empty} md-typescale-body-small`}>该分类下暂无事件。</div>
        )}
        {groups.map((group: DayGroup) => {
          const { md, weekday } = dateLabel(group.date)
          return (
            <section key={group.date} className={styles.dayGroup}>
              <header className={`${styles.dayHead} md-typescale-label-medium`}>
                <span className={styles.dayDate}>{md}</span>
                <span className={styles.dayWeek}>{weekday}</span>
              </header>
              <ul className={styles.eventList}>
                {group.events.map((evt: CalendarEvent) => (
                  <li key={evt.id} className={styles.eventRow}>
                    <span
                      className={`${styles.dot} ${styles[`dot_${evt.importance}`]}`}
                      title={`重要性：${IMPORTANCE_LABEL[evt.importance]}`}
                      aria-label={`重要性：${IMPORTANCE_LABEL[evt.importance]}`}
                    />
                    <span className={`${styles.time} md-typescale-label-small`}>{evt.time}</span>
                    <span className={`news-tag ${styles.tag} md-typescale-label-small`}>{evt.category}</span>
                    <span className={styles.eventMain}>
                      <span className="md-typescale-body-small">{evt.title}</span>
                      <span className={`${styles.related} md-typescale-label-small`}>{evt.related}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )
        })}
      </div>

      <footer className={`${styles.legendBar} md-typescale-label-small`}>
        <span>
          <i className={`${styles.dot} ${styles.dot_high}`} /> 高
        </span>
        <span>
          <i className={`${styles.dot} ${styles.dot_medium}`} /> 中
        </span>
        <span>
          <i className={`${styles.dot} ${styles.dot_low}`} /> 低
        </span>
        <span className={styles.legendNote}>重要性</span>
      </footer>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const EVENT_CALENDAR_SPEC: PanelSpec<'events'> = {
  type: 'events',
  component: EventCalendarPanel,
  meta: {
    label: '财经日历',
    icon: 'calendar_month',
    w: 4,
    h: 12,
    minW: 3,
    minH: 8,
    lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' },
  },
  commands: ['CAL'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
