// SPDX-License-Identifier: AGPL-3.0-only
import { always } from '@antithesishq/bombadil'
import { actions, extract } from '@antithesishq/bombadil/browser'
export {
  noConsoleErrors,
  noHttpErrorCodes,
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
} from '@antithesishq/bombadil/browser/defaults'
// 默认导航在工作台加载完前反复刷新。保留随机操作，允许连续等待首屏。
export { clicks, inputs, scroll } from '@antithesishq/bombadil/browser/defaults/actions'
export const wait = actions(() => ['Wait'])

const invalidReading = extract(({ document }) =>
  /\b(?:NaN|undefined|Infinity)\b|\[object Object\]/.test(document.body?.innerText ?? ''),
)
const missingReason = extract(({ document }) =>
  [...document.querySelectorAll<HTMLElement>('.kc-ot-feedback')].some(
    (box) =>
      !box.innerText.trim() ||
      /^(下单失败|提交失败|委托失败|order failed|submission failed)[：。！.!:]?$/iu.test(box.innerText.trim()),
  ),
)
// 仓位簿的数量格显示「多 3 / 2」，可卖等于持仓时省略第二个数。
const oversold = extract(({ document }) => {
  for (const cell of document.querySelectorAll<HTMLElement>('td,[role="cell"],[role="gridcell"]')) {
    const size = /(?:多|空|Long|Short)\s*([\d.]+)\s*\/\s*([\d.]+)$/i.exec(cell.innerText.replaceAll(',', '').trim())
    if (size && Number(size[2]) > Number(size[1])) return true
  }
  return false
})

export const validReadings = always(() => !invalidReading.current)
export const orderFailureExplained = always(() => !missingReason.current)
export const sellableWithinPosition = always(() => !oversold.current)
