// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
// 图上右键的「复制价格」（照 TradingView 图表右键的 Copy price，2026-10-10 在 tradingview.com 的图上读到这一项）。
// 复制的是指针那一价，按品种的小数位取整并补足位数（100.50 不写成 100.5），不带千分位，粘到数字框里直接能用。
// TradingView 复制进剪贴板的具体文本格式没法核对：待核对。

/** 要放进剪贴板的价格文本：precision 位小数。 */
export const priceCopyText = (price: number, precision: number): string =>
  price.toFixed(Math.min(20, Math.max(0, Math.round(precision))))

/** 菜单上显示的价格：带千分位，不补零（同一张菜单里复制价格、告警、交易项都用这一个写法）。进剪贴板的文本、下单的价格不走它。 */
export const priceLabel = (price: number): string => price.toLocaleString('en-US', { maximumFractionDigits: 10 })

export type CopyResult = { ok: true } | { ok: false; message: string }

/** 写剪贴板。浏览器不给（没有剪贴板接口、没有权限、页面没焦点）时返回原因，不静默失败。 */
export async function copyText(
  text: string,
  clipboard: Pick<Clipboard, 'writeText'> | null = typeof navigator === 'undefined'
    ? null
    : (navigator.clipboard ?? null),
): Promise<CopyResult> {
  if (!clipboard) return { ok: false, message: t`价格没复制：这个浏览器环境不能写剪贴板` }
  try {
    await clipboard.writeText(text)
    return { ok: true }
  } catch (error) {
    const denied = error instanceof DOMException && error.name === 'NotAllowedError'
    return {
      ok: false,
      message: denied ? t`价格没复制：浏览器没有给剪贴板权限` : t`价格没复制：写剪贴板出错了`,
    }
  }
}

/**
 * 把一张 PNG 写进剪贴板（截图的「复制图片」，照 TradingView 截图菜单的 Copy image）。浏览器没有图片剪贴板
 * （没有 clipboard.write 或 ClipboardItem）、不给权限时返回原因，提示改用下载。
 */
export async function copyImage(
  image: Blob,
  clipboard: Pick<Clipboard, 'write'> | null = typeof navigator === 'undefined' ? null : (navigator.clipboard ?? null),
): Promise<CopyResult> {
  if (!clipboard || typeof clipboard.write !== 'function' || typeof ClipboardItem === 'undefined')
    return { ok: false, message: t`图片没复制：这个浏览器不能往剪贴板写图片，请用「下载图片」` }
  try {
    await clipboard.write([new ClipboardItem({ [image.type]: image })])
    return { ok: true }
  } catch (error) {
    const denied = error instanceof DOMException && error.name === 'NotAllowedError'
    return {
      ok: false,
      message: denied
        ? t`图片没复制：浏览器没有给剪贴板权限，请用「下载图片」`
        : t`图片没复制：写剪贴板出错了，请用「下载图片」`,
    }
  }
}
