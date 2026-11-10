// SPDX-License-Identifier: AGPL-3.0-only
import { expect, type Locator } from '@playwright/test'

/**
 * 等菜单的入场动画放完（淡入、从触发处轻升，src/ui/ui.css 的 .k-pop）：挂上了、不在 data-starting-style / data-ending-style、
 * 没有还在跑的动画、不透明。按条件轮询，不加固定等待。
 *
 * 为什么要等（2026-11-10，main 上 CI 的 chart-measure、chart-drawings、ask-agent 在机器忙时超时或报「菜单还不是不透明的」）：
 * - 只等 getAnimations() 不够：data-starting-style 还挂着的那几帧里过渡还没开始，动画列表是空的，读到的透明度是 0。
 * - 动画没放完就点菜单项，Playwright 的稳定性检查会失败，它重试时换着对齐方式强制滚动；测试页比视口高时（面板 400 高、视口 360）
 *   一滚，悬停展开的菜单的触发按钮就从静止的鼠标下面移开，菜单收起，之后没人再悬停，点击只能等到超时。
 */
export async function menuSettled(menu: Locator) {
  await expect(menu).toBeVisible()
  // 轮询返回还差哪一项，超时的报错里能看出卡在哪
  await expect
    .poll(() =>
      menu.evaluate((element) => {
        if (element.hasAttribute('data-starting-style')) return 'starting-style'
        if (element.hasAttribute('data-ending-style')) return 'ending-style'
        const running = element
          .getAnimations({ subtree: true })
          .filter((animation) => animation.playState === 'running')
        if (running.length > 0)
          return `running ${running
            .map((animation) => {
              const target = (animation.effect as KeyframeEffect | null)?.target
              const name =
                (animation as CSSTransition).transitionProperty ?? (animation as CSSAnimation).animationName ?? 'anim'
              const timing = animation.effect?.getComputedTiming()
              return `${name}@${target?.className?.toString().slice(0, 24)} ${Math.round(Number(timing?.localTime ?? 0))}/${String(timing?.endTime)}`
            })
            .join(', ')}`
        const opacity = getComputedStyle(element).opacity
        return opacity === '1' ? 'settled' : `opacity ${opacity}`
      }),
    )
    .toBe('settled')
}
