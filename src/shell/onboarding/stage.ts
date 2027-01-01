// SPDX-License-Identifier: AGPL-3.0-only

// 把真工作台缩到右边当舞台：只给它加 transform（onboarding.css），引导期间 inert。

const app = () => document.querySelector<HTMLElement>('.kc-app')

/** 左栏宽与缩放：宽屏 400、0.74；窄屏 340，缩放按剩余宽度算。 */
export function stageLayout(width: number, height: number) {
  const column = width >= 1440 ? 400 : 340
  const x = column + 64
  const scale = Math.min(0.74, ((width - x) / width) * 1.042)
  return { column, x, y: (height - height * scale) / 2, scale }
}

function place(root: HTMLElement) {
  const { column, x, y, scale } = stageLayout(window.innerWidth, window.innerHeight)
  root.style.setProperty('--onb-column', `${column}px`)
  root.style.setProperty('--onb-x', `${x}px`)
  root.style.setProperty('--onb-y', `${y}px`)
  root.style.setProperty('--onb-scale', String(scale))
}

/** 上台：返回撤台函数（跳过、收尾、组件卸载都走它）。 */
export function openStage(): () => void {
  const root = document.documentElement
  const move = () => place(root)
  move()
  root.dataset.onb = 'stage'
  delete root.dataset.onbBoot
  // 对话框挂在工作台里面（本身在浏览器顶层），所以逐个让工作台的其余部分 inert，不动对话框。
  const frozen = [...(app()?.children ?? [])].filter(
    (child): child is HTMLElement => child instanceof HTMLElement && !child.matches('dialog'),
  )
  for (const child of frozen) child.inert = true
  window.addEventListener('resize', move)
  return () => {
    window.removeEventListener('resize', move)
    delete root.dataset.onb
    for (const name of ['--onb-column', '--onb-x', '--onb-y', '--onb-scale']) root.style.removeProperty(name)
    for (const child of frozen) child.inert = false
  }
}

/** 收尾：工作台放大到全屏。 */
export const enterStage = () => {
  document.documentElement.dataset.onb = 'enter'
}

/** 收尾后焦点交给图表。 */
export const focusChart = () =>
  app()?.querySelector<HTMLElement>('.kv-chart')?.closest<HTMLElement>('[tabindex]')?.focus()
