// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { i18n } from '../../i18n/i18n'
import { renderProblem } from '../../i18n/problem'
import type { ThemeFocus } from '../../analysis/theme-focus'
import type { ThemeCount, ThemeLink } from '../../analysis/theme-link'

// 整屏联动的说明文字（#3124）：选中题材按什么认的票、每一格怎么跟的。都在渲染时调，按当前语言取。

/** 涨跌幅（百分数）的写法与方向；没有是「—」。 */
export function moveOf(change: number | null): { text: string; tone: 'up' | 'down' | 'flat' } {
  if (change === null) return { text: '—', tone: 'flat' }
  const text = Math.abs(change).toFixed(2)
  if (Number(text) === 0) return { text: '0.00%', tone: 'flat' }
  return change > 0 ? { text: `+${text}%`, tone: 'up' } : { text: `−${text}%`, tone: 'down' }
}

const reasonOf = (reason: Exclude<Extract<ThemeFocus, { status: 'unknown' }>['reason'], undefined>): string =>
  typeof reason === 'string' ? reason : renderProblem(reason, i18n)

/** 题材条右边那句：这个题材的票是按什么认出来的；认不出时说为什么没筛。 */
export function focusText(focus: ThemeFocus): string {
  if (focus.status === 'none') return ''
  if (focus.status === 'loading') return t`正在认哪些票属于它，先不筛`
  if (focus.status === 'unknown')
    return focus.reason === undefined
      ? t`涨停原因、行业、新浪板块里都没有这个名字，没有筛`
      : t`没有筛：${reasonOf(focus.reason)}`
  const count = focus.members.size
  if (focus.basis === 'board') return t`认出 ${count} 只，按新浪板块现在的成分`
  if (focus.basis === 'industry') return t`认出 ${count} 只，按行业，只认得涨停、炸板、跌停过的票`
  if (focus.basis === 'previous') return t`认出 ${count} 只，按前一个交易日的涨停原因`
  if (focus.partial !== undefined) return t`认出 ${count} 只，按当天的涨停原因；前一个交易日的没取到`
  return t`认出 ${count} 只，按涨停原因，只认得当天和前一个交易日涨停过的票`
}

/** 每一格的那句话；没选题材时没有。empty 为真是这一格一只都没有，正文换成这句。 */
export function tileText(
  link: ThemeLink,
  focus: ThemeFocus,
  count: ThemeCount,
): { text: string; empty?: boolean } | null {
  if (focus.status === 'none') return null
  const { name } = focus
  if (link.kind === 'none') return { text: link.why === 'market' ? t`这格是全市场的数，不分题材` : t`这格不分题材` }
  if (focus.status === 'loading') return { text: t`正在认「${name}」的票，先显示全部` }
  if (link.kind === 'themes') {
    if (!count) return { text: t`这格还没有名字可比，不分「${name}」` }
    return count.kept > 0
      ? { text: t`亮着的是「${name}」，别的变暗` }
      : { text: t`这格的 ${count.total} 个名字里没有「${name}」，没有变暗` }
  }
  if (focus.status === 'unknown') return { text: t`认不出「${name}」的票，显示的是全部` }
  if (!count) return { text: t`只看「${name}」` }
  if (count.total > 0 && count.kept === 0)
    return { text: t`这格 ${count.total} 只里没有认得出是「${name}」的票`, empty: true }
  const kept = t`只看「${name}」：${count.total} 只里的 ${count.kept} 只`
  return { text: link.head ? t`${kept}；上面的比例和晋级率是全市场的` : kept }
}
