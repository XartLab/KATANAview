// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { recapSpans } from '../desk-model'
import { marketHead } from '../market-head-model'
import type { MoodLack } from '../mood-lack'
import { RecapHeadView } from './RecapHeadView'

beforeAll(() => activateLocale('zh-CN'))

const head = marketHead({ latest: '2026-12-25', indices: [], breadth: [], sentiment: [], history: [], intraday: [] })
const render = (spansLack: MoodLack | null) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <RecapHeadView
        head={head}
        series={() => []}
        spans={recapSpans([], 3)}
        reason={null}
        lack={null}
        shareLack={null}
        amountLack={null}
        spansLack={spansLack}
      />
    </I18nProvider>,
  )

describe('盘后报头的五个时段（#3124）', () => {
  it('涨停原因表那天缺档：报头写这天没有，不写涨停 0', () => {
    const html = render({ kind: 'past', detail: '' })
    expect(html).toContain('这天没有')
    expect(html).not.toContain('涨停 0')
  })

  it('表在取就写取数中，取坏了写没取到；表有行才写封住几只', () => {
    expect(render({ kind: 'loading', detail: '' })).toContain('取数中')
    expect(render({ kind: 'failed', detail: '' })).toContain('行情没取到')
    expect(render(null)).toContain('涨停 0')
  })
})
