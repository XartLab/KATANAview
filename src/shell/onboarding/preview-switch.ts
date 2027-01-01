// SPDX-License-Identifier: AGPL-3.0-only
import { lastCloseOf } from '../../panels/chart/hud/last-close'
import { scheduleInterval } from '../../time/ui-clock'
import { setPreviewSymbol } from '../../workspace/preview-symbol'

// 换预览品种时，旧画面原样盖在工作台上，等图表自己的那份 K 线到手、盘口和下单两块也不在加载了，再一起揭开。
// 数据只由图表取一次；取不到就换回原来的品种，右边从头到尾没有空图。

const POLL_MS = 60
const GIVE_UP_MS = 10_000
const FADE_MS = 240
/** 工作台里会停在半中间的滚动区。逐个元素问滚到哪要强制排版，太慢。 */
const SCROLLERS = '.kc-ob-scroll, .kc-ot'
const BUSY = /加载中|正在加载|正在取/u

let cover: HTMLElement | null = null
/** 最后一次完整显示出来的预览品种；null 是工作台自己的品种。 */
let showing: string | null = null

export type PreviewChart = { id: string | undefined; symbol: string | null }

const stage = () => document.querySelector<HTMLElement>('.kc-app > .kc-stage-row')

function ready(chart: PreviewChart, preview: string | null): boolean {
  const symbol = preview ?? chart.symbol
  const row = stage()
  if (!symbol || !chart.id || !row) return true
  if (!lastCloseOf(chart.id, symbol)) return false
  // i18n-ignore：界面只有中文，这里读的是屏幕上的加载字样。
  return !row.querySelector('.kc-loading-orbit') && !BUSY.test(row.textContent ?? '')
}

function freeze() {
  const row = stage()
  if (cover || !row) return
  const copy = row.cloneNode(true) as HTMLElement
  copy.classList.add('kc-onb-freeze')
  copy.inert = true
  copy.setAttribute('aria-hidden', 'true')
  Object.assign(copy.style, {
    left: `${row.offsetLeft}px`,
    top: `${row.offsetTop}px`,
    width: `${row.offsetWidth}px`,
    height: `${row.offsetHeight}px`,
  })
  row.parentElement?.append(copy)
  const canvases = copy.querySelectorAll('canvas')
  row.querySelectorAll('canvas').forEach((source, index) => {
    if (source.width && source.height) canvases[index]?.getContext('2d')?.drawImage(source, 0, 0)
  })
  const copies = copy.querySelectorAll(SCROLLERS)
  row.querySelectorAll(SCROLLERS).forEach((source, index) => {
    copies[index]?.scrollTo(source.scrollLeft, source.scrollTop)
  })
  cover = copy
}

/** 揭开盖子：旧画面淡掉。只动透明度，显卡自己做，主线程忙也不掉帧。 */
function fadeCover() {
  const old = cover
  cover = null
  if (!old) return
  old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, easing: 'ease-out', fill: 'forwards' }).onfinish =
    () => old.remove()
}

export function liftCover() {
  cover = null
  for (const old of document.querySelectorAll('.kc-onb-freeze')) old.remove()
}

/** 初始化界面关掉时：忘掉预览，揭开盖子。 */
export function endPreview() {
  liftCover()
  showing = null
  setPreviewSymbol(null)
}

export function switchPreview(
  chart: PreviewChart,
  symbol: string | null,
  settled: (arrived: boolean) => void,
): () => void {
  // 现在这张图本来就没画出来时没有可保住的旧画面，直接换。
  if (symbol !== showing && ready(chart, showing)) freeze()
  setPreviewSymbol(symbol)
  let wanted = symbol
  let hits = 0
  let waited = 0
  const stop = scheduleInterval(() => {
    waited += POLL_MS
    hits = ready(chart, wanted) ? hits + 1 : 0
    if (hits >= 3) {
      showing = wanted
    } else if (waited >= GIVE_UP_MS && wanted !== showing) {
      wanted = showing
      waited = 0
      setPreviewSymbol(wanted)
      return
    } else if (waited < GIVE_UP_MS) return
    fadeCover()
    settled(wanted === symbol)
    stop()
  }, POLL_MS)
  return stop
}
