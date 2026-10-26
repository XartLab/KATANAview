// SPDX-License-Identifier: AGPL-3.0-only

// 点阵纹理（dataviz.md §3「面」：4px 实、2px 空，同 Meter 的填充条；组件卡 Meter 的 repeating-linear-gradient(… 4px, transparent 4px 6px)）。
// Vega 的 fill 只认纯色与渐变，渐变的停靠点是相对包围盒的比例，柱高不同就对不齐，做不出固定 4 / 2 像素的纹理；
// 所以把 Canvas 的 CanvasPattern 当信号值塞进去：规格里写 fill: { expr: 'dotUp' }（plot-theme 里柱与面的默认填充就是它），
// Vega 的画布渲染器直接把 fillStyle 设成这个对象。条纹横着排、从基线往上数，所以按图的高度算相位，柱底总是整段的 4px 实。
// SVG / 无头渲染器（renderer none）里没有 CanvasPattern：测试自己传一个工厂，值是什么场景图里 fill 就是什么。

export const DOT_UP = 'dotUp'
export const DOT_DOWN = 'dotDown'
export const DOT_NEUTRAL = 'dotNeutral'
export const DOT_PARAMS = [DOT_UP, DOT_DOWN, DOT_NEUTRAL].map((name) => ({ name, value: null }))

/** phase：图的高度（像素）除以 6 的余数；工厂按它把纹理对齐到基线。 */
export type DotFactory = (phase: number) => Record<string, unknown>

export const SOLID = 4
export const GAP = 2
export const PERIOD = SOLID + GAP

/** 第 row 行（距图顶 row 像素）是不是实的：从基线（高度 height）往上数，4 实 2 空。 */
export const isSolidRow = (row: number, phase: number) => (((phase - row - 1) % PERIOD) + PERIOD) % PERIOD < SOLID

export function canvasDots(colors: { up: string; down: string; neutral: string }): DotFactory {
  return (phase) => {
    const ratio = window.devicePixelRatio || 1
    const make = (color: string) => {
      const tile = document.createElement('canvas')
      tile.width = PERIOD * ratio
      tile.height = PERIOD * ratio
      const context = tile.getContext('2d')
      if (!context) return null
      context.fillStyle = color
      for (let row = 0; row < PERIOD; row++)
        if (isSolidRow(row, phase)) context.fillRect(0, row * ratio, PERIOD * ratio, ratio)
      const pattern = context.createPattern(tile, 'repeat')
      pattern?.setTransform(new DOMMatrix().scale(1 / ratio))
      return pattern
    }
    return { [DOT_UP]: make(colors.up), [DOT_DOWN]: make(colors.down), [DOT_NEUTRAL]: make(colors.neutral) }
  }
}
