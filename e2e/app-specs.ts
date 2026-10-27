// SPDX-License-Identifier: AGPL-3.0-only
// 浏览器测试的分组名单（#1171）：哪些 spec 要走整个应用（根目录的开发服务器，APP_ORIGIN / APP_PORT），其余只要面板测试台。
// playwright.config.ts 按 E2E_GROUP 只起本组要的开发服务器（两个 vite 同时在内存里要近 4GB，云端机器的上限 6.1GB 装不下，#1151），
// scripts/e2e.mjs 与 scripts/e2e-route.mjs 读它把命令行路径分给对应的组；scripts/e2e-groups.test.ts 保证它与「谁引用了 APP_ORIGIN / APP_PORT」一致。
// 路径相对 e2e/；以 / 结尾的是目录。

/** 整个应用组：引用了 APP_ORIGIN / APP_PORT 的 spec，含经 journeys/app.ts 这类共用夹具间接引用的（流程测试目录，和 shortcuts-hotkey）。 */
export const APP_SPECS: readonly string[] = [
  'a11y-regression.spec.ts',
  'agent-external.spec.ts',
  'agent-trial.spec.ts',
  'agent-verify.spec.ts',
  'ask-agent.spec.ts',
  'first-screen.spec.ts',
  'focus-return.spec.ts',
  'journeys/',
  'keyboard-basics.spec.ts',
  'keyboard-narrow.spec.ts',
  'layout-presets.spec.ts',
  'main-menu.spec.ts',
  'multi-window.spec.ts',
  'quick-search.spec.ts',
  'screen-reader.spec.ts',
  'shortcuts-hotkey.spec.ts',
  'sound-events.spec.ts',
  'text-contrast.spec.ts',
  'text-spacing.spec.ts',
  'training.spec.ts',
  'watchlist-notes.spec.ts',
]

/**
 * APP_SPECS 里同时也有面板测试台用例（要面板测试页的 vite：openPanel、panel.html、agents.html、PAGE_ORIGIN）的 spec。
 * 约定：这些用例都包在标题为 HARNESS_DESCRIBE 的顶层 describe 里。面板组另开项目只跑这个 describe，整个应用组用 grepInvert 跳过它，
 * 所以整个应用组不必再起面板测试页的 vite。describe 里不许有截图比对（scripts/e2e-groups.test.ts 查），多出来的项目名因此进不了截图基线路径。
 */
export const MIXED_SPECS: readonly string[] = [
  'a11y-regression.spec.ts',
  'keyboard-narrow.spec.ts',
  'screen-reader.spec.ts',
  'text-contrast.spec.ts',
]
export const HARNESS_DESCRIBE = '面板测试台'

/** 路径（相对 e2e/）是不是名单里的某一项，或在名单里的目录之下。 */
export function inAppSpecs(path: string): boolean {
  return APP_SPECS.some((entry) => (entry.endsWith('/') ? path.startsWith(entry) : path === entry))
}

/** Playwright 的 testMatch / testIgnore 用的 glob（目录只含其中的 spec，不含 journeys/app.ts 这类被引入的辅助文件）。 */
export const toGlobs = (entries: readonly string[]): string[] =>
  entries.map((entry) => (entry.endsWith('/') ? `**/${entry}*.spec.ts` : `**/${entry}`))
