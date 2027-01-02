// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it, vi } from 'vite-plus/test'
import { bindChartClickInput, tradingPlot } from './chart-click-input'

function setup(enabled = true, drawing = false, picking = false) {
  const win = new EventTarget()
  const plot = Object.assign(new EventTarget(), { ownerDocument: { defaultView: win } }) as unknown as HTMLElement
  const surface = new EventTarget() as HTMLElement
  const submit = vi.fn()
  const order = { key: 'buy|limit|100' }
  const held = vi.fn()
  const root = tradingPlot(plot, false, drawing, 'crosshair', picking)
  if (root)
    bindChartClickInput(root, surface, { enabled, onHold: held, orderAt: () => ({ key: order.key, run: submit }) })
  const pointer = (type: string, x = 10, button = 0, shiftKey = false) =>
    surface.dispatchEvent(
      Object.assign(new Event(type, { cancelable: true }), {
        clientX: x,
        clientY: 20,
        pointerType: 'mouse',
        pointerId: 1,
        button,
        shiftKey,
      }),
    )
  const click = () => {
    pointer('pointerdown')
    pointer('pointerup')
  }
  const space = (down: boolean) =>
    (down ? plot : win).dispatchEvent(Object.assign(new Event(down ? 'keydown' : 'keyup'), { code: 'Space' }))
  return { pointer, click, space, submit, held, win, plot, order }
}

it('按住的时候行情把买入翻成卖出，或价格变了：松开不下单', () => {
  const { pointer, click, submit, order } = setup()
  for (const now of ['sell|limit|100', 'buy|limit|101']) {
    order.key = 'buy|limit|100'
    pointer('pointerdown')
    order.key = now
    pointer('pointerup')
  }
  expect(submit).not.toHaveBeenCalled()
  click()
  expect(submit).toHaveBeenCalledTimes(1)
})

it('拖回原点、取消、绘图落点均不提交，普通点击一次', () => {
  const { pointer, click, submit } = setup()
  pointer('pointerdown')
  pointer('pointermove', 11)
  pointer('pointermove')
  pointer('pointerup')
  pointer('pointerdown')
  pointer('pointercancel')
  pointer('pointerup')
  expect(submit).not.toHaveBeenCalled()
  click()
  expect(submit).toHaveBeenCalledTimes(1)
  const tools = setup(true, true)
  tools.click()
  expect(tools.submit).not.toHaveBeenCalled()
})
it('右键拦补发菜单且只提交一次，按住换挡键则只留菜单', () => {
  const { pointer, submit } = setup()
  for (const shift of [false, true]) {
    pointer('pointerdown', 10, 2, shift)
    expect(pointer('contextmenu', 10, 2)).toBe(shift)
    pointer('pointerup', 10, 2, shift)
    expect(submit).toHaveBeenCalledTimes(1)
  }
})
it('按住空格临时开启，松开和窗口失焦恢复关闭', () => {
  const { click, space, submit, held, win } = setup(false)
  click()
  expect(submit).not.toHaveBeenCalled()
  space(true)
  click()
  space(false)
  click()
  expect(submit).toHaveBeenCalledTimes(1)
  space(true)
  click()
  win.dispatchEvent(new Event('blur'))
  click()
  expect(submit).toHaveBeenCalledTimes(2)
  expect(held.mock.calls).toEqual([[true], [false], [true], [false]])
})

it('输入框和菜单冒泡的空格不能开启交易', () => {
  const { plot, click, submit, space } = setup(false)
  for (const target of [{ tagName: 'INPUT' }, { role: 'menuitem' }]) {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { code: 'Space' })
    Object.defineProperty(event, 'target', { value: target })
    expect(plot.dispatchEvent(event)).toBe(true)
    click()
    space(false)
  }
  expect(submit).not.toHaveBeenCalled()
})

it('开关原本打开时，松开空格和窗口失焦不改变设置', () => {
  const { click, submit, space, win } = setup()
  space(true)
  space(false)
  click()
  win.dispatchEvent(new Event('blur'))
  click()
  expect(submit).toHaveBeenCalledTimes(2)
})

it('走法散开时点图是挑走法，左键和按住空格都不下单', () => {
  for (const enabled of [true, false]) {
    const { click, space, submit, held } = setup(enabled, false, true)
    space(true)
    click()
    expect(submit).not.toHaveBeenCalled()
    expect(held).not.toHaveBeenCalled()
  }
})
