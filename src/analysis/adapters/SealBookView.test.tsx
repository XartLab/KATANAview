// SPDX-License-Identifier: AGPL-3.0-only
// 封板盘口件：计数一行、整块降级的原因、假封写对面挂单、事带时刻、量 / 额切换、按封单额排序。行是手写的 cn.seals 行（判定在 Rust，这里只画）。
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { sealRowOf, type SealRowView } from '../seal-book-model'
import { SealBookView, type SealBookProps } from './SealBookView'

beforeAll(() => activateLocale('zh-CN'))

const at = (hhmm: string) => Date.parse(`2026-12-07T${hhmm}:00+08:00`)
let serial = 0
/** 一行 cn.seals：默认是封死的涨停票；事是 [时刻, 种类, 封单额, 上一次]。 */
function sealed(patch: Record<string, unknown> = {}, events: [string, string][] = []) {
  serial += 1
  return {
    symbol: `6${String(serial).padStart(5, '0')}.XSHG`,
    name: `票${serial}`,
    side: 'up',
    streak: 1 + (serial % 4),
    status: 'real',
    limitPrice: 11,
    qty: 100_000 * serial,
    amount: 1_100_000 * serial,
    against: 0,
    depthAt: at('14:56'),
    lastEvent: events.at(-1)?.[1] ?? null,
    lastEventAt: events.length ? at(events.at(-1)![0]) : null,
    opens: events.filter(([, kind]) => kind === 'open').length,
    drops: events.filter(([, kind]) => kind === 'drop').length,
    eventCount: events.length,
    events: JSON.stringify(events.map(([hhmm, kind]) => [at(hhmm), kind, null, null])),
    trail: JSON.stringify([[at('09:30'), 1e6]]),
    ...patch,
  }
}
const sample = () => [
  sealed(),
  sealed({}, [
    ['09:31', 'seal'],
    ['10:30', 'drop'],
  ]),
  sealed({}, [
    ['09:35', 'seal'],
    ['10:40', 'open'],
    ['10:55', 'reseal'],
  ]),
  sealed({ status: 'none', qty: null, amount: null, against: null }, [
    ['09:40', 'seal'],
    ['13:45', 'open'],
  ]),
  sealed({ status: 'fake', qty: 0, amount: 0, against: 12_000 }),
  sealed({ status: 'pending', reason: 'suspended', qty: null, amount: null, against: null }),
  sealed({ side: 'down', limitPrice: 9 }),
  sealed({ side: 'down', status: 'none', qty: null, amount: null }, [
    ['09:50', 'seal'],
    ['14:10', 'open'],
  ]),
]
const rowsAt = async (_text: string, params: Record<string, unknown> = {}) => {
  const raw = params.date
    ? sample().map((row) => ({ ...row, status: 'pending', reason: 'historical', events: null, trail: null }))
    : sample()
  return { rows: raw.flatMap((row) => sealRowOf(row) ?? []) }
}

const render = (props: Partial<SealBookProps> & { rows: readonly SealRowView[] }) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <SealBookView asOf={null} view="list" thin={5} side="up" metric="amount" sort="seal" {...props} />
    </I18nProvider>,
  )

/** 分钟走势：[时刻, 封单额（万）]。 */
const trail = (...points: [string, number][]) => JSON.stringify(points.map(([hhmm, wan]) => [at(hhmm), wan * 1e4]))

const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('封板盘口件', () => {
  it('收盘后：计数一行对得上，真封在前按封单额从大到小，假封写卖盘挂单，事带时刻', async () => {
    const { rows } = await rowsAt('2026-12-07T15:30:00')
    const up = rows.filter((row) => row.side === 'up')
    const html = render({ rows, asOf: Date.parse('2026-12-07T14:56:30+08:00') })
    const real = up.filter((row) => row.status === 'real').length
    const fake = up.filter((row) => row.status === 'fake').length
    expect(textOf(html)).toContain(`真封 ${real} 假封 ${fake}`)
    expect(html).toContain('盘口 14:56')
    const statuses = [...html.matchAll(/data-status="(\w+)"/g)].map((match) => match[1])
    expect(statuses.indexOf('fake')).toBeGreaterThan(statuses.lastIndexOf('real'))
    expect(html).toMatch(/卖 [\d.,]+万?股/)
    expect(textOf(html)).toContain('炸板 13:45')
    expect(textOf(html)).toContain('骤减 10:30')
    expect(textOf(html)).toContain('回封 10:55')
    expect(statuses.length).toBe(up.length)
  })

  it('封得牢吗：不稳的在前，答案里的只数、回数跟列表对得上；没封死的写原因不写数', () => {
    // 三只封着的：一只剩 2 成、一只满、一只炸过又封回来；一只炸了没回来；一只假封。
    const rows = [
      sealed({ name: '还满着', amount: 9e6, trail: trail(['09:30', 900], ['14:56', 900]) }, [['09:30', 'seal']]),
      sealed({ name: '快没了', amount: 2e6, trail: trail(['09:30', 1000], ['14:56', 200]) }, [['09:30', 'seal']]),
      sealed(
        {
          name: '炸了没回来',
          status: 'none',
          amount: null,
          trail: trail(['09:40', 500], ['13:44', 400], ['13:45', 0]),
        },
        [
          ['09:40', 'seal'],
          ['13:45', 'open'],
        ],
      ),
      sealed({ name: '从没封死', status: 'fake', amount: 0, trail: trail(['09:30', 0]) }),
    ].flatMap((raw) => sealRowOf(raw) ?? [])
    const html = render({ rows, view: 'hold', asOf: at('14:56') })
    const names = [...html.matchAll(/data-key="[^"]+" data-group="(\w+)"/g)].map((match) => match[1])
    expect(names).toEqual(['shaky', 'firm', 'open', 'open'])
    const text = textOf(html)
    expect(text).toContain('薄过 1 回 炸了 0 0%')
    expect(text).toContain('没薄过 2 回 炸了 1 50%')
    expect(text).toContain('2.0 成')
    expect(text).toContain('假封')
    expect(html).not.toContain('NaN')
  })

  it('封得牢吗：剩几成往下取到一位小数，跟门槛不矛盾', () => {
    const rows = [
      sealed({ name: '剩一半多', amount: 598e4, trail: trail(['09:40', 1000], ['14:56', 598]) }, [['09:40', 'seal']]),
    ].flatMap((raw) => sealRowOf(raw) ?? [])
    const html = render({ rows, view: 'hold', asOf: at('14:56'), thin: 6 })
    expect(html).toContain('data-group="shaky"')
    expect(textOf(html)).toContain('5.9 成')
  })

  it('封得牢吗：整块取不到时写原因、照列明细，不画空图', async () => {
    const { rows } = await rowsAt('2026-12-07T10:00:00', { date: '2026-12-04' })
    const html = render({ rows, view: 'hold' })
    expect(html).toContain('data-reason="historical"')
    expect(html).not.toContain('data-testid="seal-hold"')
    expect(html).toContain('<tbody>')
  })

  it('跌停池：翘板带时刻，真封用跌停一侧的颜色', async () => {
    const { rows } = await rowsAt('2026-12-07T15:30:00')
    const html = render({ rows, side: 'down' })
    expect(textOf(html)).toContain('翘板 14:10')
    expect(html).toContain('kc-sb-chip is-down')
    expect(html).not.toContain('kc-sb-chip is-up')
  })

  it('历史日期：整块写一句原因，每一行写「历史日期」', async () => {
    const { rows } = await rowsAt('2026-12-07T10:00:00', { date: '2026-12-04' })
    const html = render({ rows })
    expect(html).toContain('data-reason="historical"')
    expect(html).toContain('往日补不回来')
  })

  it('没有五档：整块写去哪里配，并附服务给的细节', async () => {
    const { rows } = await rowsAt('2026-12-07T15:30:00')
    const none = rows.map((row) => ({ ...row, status: 'pending' as const, reason: 'no_depth' as const }))
    const html = render({ rows: none, incomplete: 'No five-level depth: 选定的源不提供五档盘口' })
    expect(html).toContain('data-reason="no_depth"')
    expect(html).toContain('五档盘口')
    expect(html).toContain('选定的源不提供五档盘口')
  })

  it('切到封单量：表头与读数写股', async () => {
    const { rows } = await rowsAt('2026-12-07T15:30:00')
    const html = render({ rows, metric: 'qty' })
    expect(html).toContain('>封单量<')
    expect(html).toMatch(/kc-sb-seal-text">[\d.,]+[万亿]?股</)
  })
})
