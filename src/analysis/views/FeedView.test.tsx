// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { missingNewsNames } from '../news-source'
import { FeedView } from './FeedView'

beforeAll(() => activateLocale('zh-CN'))

const rows = [{ id: 'a', time: 0, title: '一条快讯', important: true, sources: 'cls,jin10' }]
const render = (missing: string[] = []) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <FeedView
        rows={rows}
        fields={{ time: 'time', name: 'title', type: 'important', source: 'sources' }}
        typeLabels={{ true: '重要' }}
        missing={missing}
      />
    </I18nProvider>,
  )

describe('快讯流的来源', () => {
  it('写出是哪几家报的', () => {
    expect(render()).toContain('财联社 · 金十')
    expect(render()).not.toContain('暂时没取到')
  })

  it('没取到的几家写在顶上，已有的照画', () => {
    const missing = missingNewsNames(i18n, 'Market news unavailable (cls): timeout; Market news unavailable (x1): y')
    expect(missing).toEqual(['财联社', 'x1'])
    expect(render(missing)).toContain('财联社、x1暂时没取到')
    expect(render(missing)).toContain('一条快讯')
  })
})
