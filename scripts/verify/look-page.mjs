// SPDX-License-Identifier: AGPL-3.0-only
// 在页面里跑的量尺（page.evaluate 把它序列化送进浏览器，所以必须自包含，不能引用本文件外的任何东西）。
// 只读：量 .kc-board 里每一格（.kc-board-tile）用户看得到的东西，返回原始数据；算成指标在 look-core.mjs。
export function measureBoard() {
  const board = document.querySelector('.kc-board')
  if (!board) return { error: '页面上没有看板（.kc-board）' }
  const view = { w: innerWidth, h: innerHeight }
  const visible = (el) => {
    const rect = el.getBoundingClientRect()
    if (
      rect.width <= 0 ||
      rect.height <= 0 ||
      rect.right < 0 ||
      rect.bottom < 0 ||
      rect.left > view.w ||
      rect.top > view.h
    )
      return false
    const style = getComputedStyle(el)
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0
  }
  const alpha = (color) => {
    const m = /^rgba\(.*,\s*([\d.]+)\)$/.exec(color) ?? /\/\s*([\d.]+)\)$/.exec(color)
    return color === 'transparent' ? 0 : m ? Number(m[1]) : 1
  }
  const bgChain = (el) => {
    const chain = []
    for (let node = el; node; node = node.parentElement) {
      const color = getComputedStyle(node).backgroundColor
      if (alpha(color) > 0) {
        chain.push(color)
        if (alpha(color) === 1) break
      }
    }
    return chain
  }
  const opacityOf = (el) => {
    let product = 1
    for (let node = el; node && node !== board.parentElement; node = node.parentElement)
      product *= Number(getComputedStyle(node).opacity)
    return Math.round(product * 100) / 100
  }
  const directText = (el) => [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim() !== '')
  const used = {}
  const touch = (color, prop, el, tile) => {
    if (!color || alpha(color) === 0) return
    const entry = (used[color] ??= {
      count: 0,
      props: {},
      sample: `${tile} ${el.tagName.toLowerCase()}.${String(el.getAttribute('class') ?? '').split(' ')[0]}`,
    })
    entry.count += 1
    entry.props[prop] = (entry.props[prop] ?? 0) + 1
  }
  const fontSizes = {}
  const families = {}
  const smoothing = {}
  const groups = new Map()
  const tiles = []

  for (const tileEl of board.querySelectorAll('.kc-board-tile')) {
    const tileRect = tileEl.getBoundingClientRect()
    if (tileRect.width <= 0) continue
    const name = tileEl.getAttribute('aria-label') ?? tileEl.textContent.trim().slice(0, 12)
    const rects = []
    const truncated = []
    const rowHeights = []
    let dataCells = 0
    let textNodes = 0
    for (const el of tileEl.querySelectorAll('*')) {
      if (!visible(el)) continue
      const style = getComputedStyle(el)
      const own = directText(el)
      if (own.length > 0) {
        textNodes += own.length
        const size = parseFloat(style.fontSize)
        const weight = Number(style.fontWeight) || 400
        const family = style.fontFamily.split(',')[0].replace(/["']/g, '').trim()
        fontSizes[`${size}px`] = (fontSizes[`${size}px`] ?? 0) + 1
        families[family] = (families[family] ?? 0) + 1
        const smooth = style.webkitFontSmoothing || 'auto'
        smoothing[smooth] = (smoothing[smooth] ?? 0) + 1
        const chain = bgChain(el)
        const opacity = opacityOf(el)
        const key = `${style.color}|${chain.join('>')}|${size}|${weight}|${opacity}`
        const group = groups.get(key) ?? {
          color: style.color,
          bgChain: chain,
          fontSize: size,
          weight,
          opacity,
          count: 0,
          sample: own[0].textContent.trim().slice(0, 16),
          tile: name,
        }
        group.count += 1
        groups.set(key, group)
        touch(style.color, 'color', el, name)
        let textLeft = Infinity
        let textRight = -Infinity
        for (const node of own) {
          const range = document.createRange()
          range.selectNodeContents(node)
          for (const r of range.getClientRects()) {
            if (r.width <= 0 || r.height <= 0) continue
            rects.push([r.left - tileRect.left, r.top - tileRect.top, r.width, r.height])
            textLeft = Math.min(textLeft, r.left)
            textRight = Math.max(textRight, r.right)
          }
        }
        const text = el.textContent.trim()
        // 被裁：自己装不下（scrollWidth），或文字越出了最近一个裁切祖先（overflow 不是 visible）的边。
        let clipper = el.parentElement
        while (clipper && clipper !== tileEl && getComputedStyle(clipper).overflowX === 'visible')
          clipper = clipper.parentElement
        const box = clipper?.getBoundingClientRect()
        const clipped =
          (el.scrollWidth > el.clientWidth + 1 && style.overflowX !== 'visible') ||
          (box !== undefined && (textRight > box.right + 1 || textLeft < box.left - 1))
        if (clipped || /[…]$|\.\.\.$/.test(text))
          truncated.push({
            text: text.slice(0, 24),
            length: text.length,
            reason: /[…]$|\.\.\.$/.test(text) ? '文字本身以省略号结尾' : '被容器裁掉（scrollWidth 大于 clientWidth）',
            header: el.getAttribute('role') === 'columnheader',
          })
      }
      touch(style.backgroundColor, 'background', el, name)
      if (parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none')
        touch(style.borderTopColor, 'border', el, name)
      if (el instanceof SVGElement) {
        if (style.fill !== 'none') touch(style.fill, 'fill', el, name)
        if (style.stroke !== 'none') touch(style.stroke, 'stroke', el, name)
      }
      if (['CANVAS', 'IMG', 'svg'].includes(el.tagName)) {
        const r = el.getBoundingClientRect()
        rects.push([r.left - tileRect.left, r.top - tileRect.top, r.width, r.height])
      }
      if (el.hasAttribute('data-col') && el.textContent.trim() !== '') dataCells += 1
      if (el.hasAttribute('data-row')) rowHeights.push(Math.round(el.getBoundingClientRect().height * 10) / 10)
    }
    const columns = []
    for (const table of tileEl.querySelectorAll('.kc-an-table-wrap')) {
      const heads = [...table.querySelectorAll('[role="columnheader"]')].map((head) => head.textContent.trim())
      const rows = [...table.querySelectorAll('[data-row]')].filter(visible)
      heads.forEach((header, index) => {
        const cells = rows
          .map((row) => row.querySelectorAll('[data-col]')[index])
          .filter(Boolean)
          .map((cell) => {
            const style = getComputedStyle(cell)
            const flexEnd = style.display.includes('flex') && /end|right/.test(style.justifyContent)
            return {
              text: cell.textContent.trim(),
              align:
                flexEnd || /right|end/.test(style.textAlign)
                  ? 'right'
                  : /center/.test(style.textAlign)
                    ? 'center'
                    : 'left',
            }
          })
        columns.push({ header, cells })
      })
    }
    tiles.push({
      name,
      rect: {
        x: Math.round(tileRect.left),
        y: Math.round(tileRect.top),
        w: Math.round(tileRect.width),
        h: Math.round(tileRect.height),
      },
      rects,
      dataCells,
      dataRows: rowHeights.length,
      rowHeights,
      textNodes,
      truncated,
      columns,
      emptyState: [...tileEl.querySelectorAll('.kc-board-idle, .kc-board-lack')].map((el) =>
        el.textContent.trim().slice(0, 60),
      ),
    })
  }
  return {
    viewport: view,
    dpr: devicePixelRatio,
    theme: document.documentElement.dataset.theme ?? null,
    updown: document.documentElement.dataset.updown ?? null,
    fontSizes,
    families,
    smoothing,
    contrastGroups: [...groups.values()],
    usedColors: used,
    tiles,
  }
}
