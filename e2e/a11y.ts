// SPDX-License-Identifier: AGPL-3.0-only
import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'

// 主要场景的无障碍回归检查（#475，审计 #470）。axe-core 官方的 Playwright 集成跑 WCAG 2.0 / 2.1 的 A 与 AA 规则
// （按 WCAG 公式量颜色对比度、名字、角色、嵌套、ARIA 合法性）；新出现的违规让用例失败，#470 里还没修的已知项列在 KNOWN，每条写票号。
// 为什么用 axe 而不是继续扩 e2e/contrast.ts：见 docs/contributing/testing.md「无障碍回归」。

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

/**
 * 已知、还没修的违规。一条 = 在 scenes 里的某个场景，axe 的 rule 在选择器匹配 target 的节点上报了违规。
 * issue 是负责修它的票；修好后这条必须删掉：条目在它的场景里一个节点都没匹配上，用例就失败（白名单不许放着过期的条目）。
 */
export type KnownViolation = {
  scenes: readonly string[]
  rule: string
  /** 匹配 axe 给出的节点选择器（iframe 与 shadow 的层级用 " >> " 连起来）。 */
  target: RegExp
  issue: string
  note: string
}

export const KNOWN: readonly KnownViolation[] = [
  {
    scenes: ['main-menu', 'new-widget'],
    rule: 'color-contrast',
    target: /\.kc-menu-info-row|\.k-pop-hint/,
    issue: '#473',
    note: '#470 P-03 / P-04：ink-300 压在菜单底上 4.45:1（菜单信息行、「未实装」提示），#473 改颜色令牌。',
  },
  {
    scenes: ['analysis'],
    rule: 'color-contrast',
    target: /\.kc-an-hist-axis/,
    issue: '#473',
    note: '#470 P-01：直方图坐标轴文字用了 ink-400（1.95:1），#473 改成 ink-300。',
  },
  {
    scenes: ['main-menu', 'new-widget'],
    rule: 'aria-hidden-focus',
    target: /data-base-ui-focus-guard/,
    issue: '#470 R-04',
    note:
      'Base UI 弹层的焦点守卫（aria-hidden 又可聚焦）。审计判断多半是误报，要用真实读屏确认；' +
      '#470 里没有单独的票，确认是误报后改成在 e2e/a11y.ts 里永久排除焦点守卫，确认有问题则开票修。',
  },
]

type Found = { rule: string; impact: string; target: string; summary: string }

async function scan(page: Page): Promise<Found[]> {
  const result = await new AxeBuilder({ page }).withTags(TAGS).analyze()
  return result.violations.flatMap((violation) =>
    violation.nodes.map((node) => ({
      rule: violation.id,
      impact: violation.impact ?? 'unknown',
      target: node.target.join(' >> '),
      summary: `${node.failureSummary?.replace(/\s+/g, ' ').trim() ?? violation.help}`,
    })),
  )
}

/**
 * 对当前页面跑 axe，返回问题清单（空 = 通过）：没在白名单里的违规，和白名单里在本场景一个节点都没匹配上的过期条目。
 * 测试里 expect(await a11yProblems(page, scene)).toEqual([])：失败时清单就是报告。
 */
export async function a11yProblems(page: Page, scene: string): Promise<string[]> {
  const found = await scan(page)
  const known = KNOWN.filter((entry) => entry.scenes.includes(scene))
  const problems: string[] = []
  for (const item of found) {
    if (known.some((entry) => entry.rule === item.rule && entry.target.test(item.target))) continue
    problems.push(`[${scene}] 新违规 ${item.rule}（${item.impact}）${item.target}：${item.summary}`)
  }
  for (const entry of known) {
    if (found.some((item) => item.rule === entry.rule && entry.target.test(item.target))) continue
    problems.push(
      `[${scene}] 白名单过期：${entry.rule} ${entry.target}（${entry.issue}）在这个场景里已经没有了，把这条从 KNOWN 删掉`,
    )
  }
  return problems
}
