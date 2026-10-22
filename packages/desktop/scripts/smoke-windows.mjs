// SPDX-License-Identifier: AGPL-3.0-only
// 多窗口的外壳验证（手动跑，不进 CI：要 Electron 二进制和显示；无头环境用 xvfb-run -a pnpm --filter @katanaview/desktop smoke:windows）。
// 用 Playwright 的 Electron 支持起真的外壳，验证 issue #399 桌面版的验收：
//   1. 开两个窗口、挪到不同位置和大小，窗口记录（userData/windows.json）里是两条，各带工作区 id、位置、大小、所在屏幕；
//   2. 退出再开：两个窗口回到原来的位置、大小，看的是原来的工作区；
//   3. 关第一个窗口（第二个是它 window.open 出来的）：第二个不跟着关；再关第二个，应用退出（非 macOS）；下次只恢复关之前那一个；
//   4. 记录里的屏幕不在了（模拟：记录里写一块不存在的副屏）：窗口落到主屏，大小限制在主屏工作区内。
// 用法：node scripts/smoke-windows.mjs      用 node_modules 里的 electron 跑 dist/main.cjs（先 pnpm desktop:build）。
// 以 root 跑时自动加 --no-sandbox（容器里验证用）。
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from '@playwright/test'

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const executable = createRequire(import.meta.url)('electron')
const failures = []
const check = (ok, what, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok || !detail ? '' : `  ← ${detail}`}`)
  if (!ok) failures.push(what)
}
const until = async (condition, timeout = 15_000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await condition()) return true
    await new Promise((done) => setTimeout(done, 100))
  }
  return false
}

const userData = mkdtempSync(join(tmpdir(), 'katana-windows-'))
const recordFile = join(userData, 'windows.json')
const record = () => JSON.parse(readFileSync(recordFile, 'utf8'))
const launch = () =>
  electron.launch({
    executablePath: executable,
    args: [
      ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      '--disable-gpu',
      `--user-data-dir=${userData}`,
      join(packageRoot, 'dist', 'main.cjs'),
    ],
    env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: '' },
    timeout: 60_000,
  })

/** 主进程里所有窗口：id、网址里的工作区、位置大小。 */
const windows = (app) =>
  app
    .evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((window) => ({
        id: window.id,
        url: window.webContents.getURL(),
        bounds: window.getBounds(),
      })),
    )
    .catch(() => [])
const waitWindows = async (app, count, timeout = 20_000) => {
  await until(async () => (await windows(app)).filter((window) => window.url.includes('#/w/')).length >= count, timeout)
  return windows(app)
}
const hashOf = (url) => new URL(url).hash
const closed = (app) => new Promise((done) => app.process().once('exit', done))
const display = (app) =>
  app.evaluate(({ screen }) => {
    const primary = screen.getPrimaryDisplay()
    return { id: primary.id, bounds: primary.bounds, workArea: primary.workArea, count: screen.getAllDisplays().length }
  })

try {
  // ── 阶段零：window.open 开出来的窗口，关掉开它的那个，它不跟着关 ──
  {
    const app = await launch()
    const [opener] = await waitWindows(app, 1)
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(
        `window.open(location.origin + location.pathname, '_blank', 'noopener'); 1`,
        true,
      ),
    )
    const both = await waitWindows(app, 2)
    check(both.length === 2, '（opener）window.open 开出第二个窗口')
    await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.close(), opener.id)
    await new Promise((done) => setTimeout(done, 1500))
    const left = await windows(app)
    check(
      left.length === 1 && left[0].id !== opener.id,
      '（opener）关掉开它的窗口，开出来的窗口还在',
      JSON.stringify(left),
    )
    await app.close().catch(() => {})
    rmSync(recordFile, { force: true })
  }

  // ── 阶段一：开两个窗口、挪位置、记录、退出再开 ──
  {
    const app = await launch()
    const first = await waitWindows(app, 1)
    check(first.length === 1, '启动开一个窗口', JSON.stringify(first))
    const firstHash = hashOf(first[0].url)
    // 从第一个窗口里 window.open 开第二个（带用户操作，跟顶栏「新窗口」一样：直接开应用，落到另一个工作区）。
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(
        `window.open(location.origin + location.pathname, '_blank', 'noopener,width=1000,height=700'); 1`,
        true,
      ),
    )
    const two = await waitWindows(app, 2)
    check(two.length === 2, '第二个窗口开出来了', JSON.stringify(two))
    const secondHash = hashOf(two.find((window) => window.id !== first[0].id)?.url ?? '')
    check(
      secondHash !== firstHash && secondHash.startsWith('#/w/'),
      '第二个窗口落在另一个工作区',
      `${firstHash} / ${secondHash}`,
    )

    const placed = [
      { x: 60, y: 50, width: 1100, height: 700 },
      { x: 300, y: 160, width: 980, height: 640 },
    ]
    await app.evaluate(({ BrowserWindow }, rects) => {
      BrowserWindow.getAllWindows().forEach((window, index) => window.setBounds(rects[index]))
    }, placed)
    // 记录是挪动后 500ms 防抖写的。
    const saved = await until(() => {
      try {
        const entries = record().windows
        return (
          entries.length === 2 &&
          placed.every((rect) =>
            entries.some(
              (window) =>
                window.bounds.x === rect.x &&
                window.bounds.y === rect.y &&
                window.bounds.width === rect.width &&
                window.bounds.height === rect.height,
            ),
          )
        )
      } catch {
        return false
      }
    })
    const written = saved ? record() : null
    check(saved, '窗口记录里是两条，位置是挪过的', JSON.stringify(written))
    check(
      written?.windows.every((window) => window.workspaceId && window.display?.id && window.display?.workArea),
      '每条带工作区 id、所在屏幕',
    )
    const exited = closed(app)
    await app.evaluate(({ app: electronApp }) => electronApp.quit())
    await exited

    // 重开：按记录恢复。
    const again = await launch()
    const restored = await waitWindows(again, 2)
    check(restored.length === 2, '重开恢复两个窗口', JSON.stringify(restored))
    const sorted = [...restored].sort((a, b) => a.bounds.x - b.bounds.x)
    check(
      sorted.every((window, index) =>
        ['x', 'y', 'width', 'height'].every((key) => window.bounds[key] === placed[index][key]),
      ),
      '位置、大小回到原来的',
      JSON.stringify(sorted.map((window) => window.bounds)),
    )
    check(
      [firstHash, secondHash].every((hash) => restored.some((window) => hashOf(window.url) === hash)),
      '看的还是原来的两个工作区',
      JSON.stringify(restored.map((window) => hashOf(window.url))),
    )

    // ── 阶段二：关第一个窗口，第二个不跟着关；再关第二个，应用退出 ──
    const [a, b] = restored
    await again.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.close(), a.id)
    await new Promise((done) => setTimeout(done, 1500))
    const left = await windows(again)
    check(left.length === 1 && left[0].id === b.id, '关掉一个窗口，别的窗口还在', JSON.stringify(left))
    await until(() => record().windows.length === 1)
    check(record().windows.length === 1, '关掉的那个窗口不再记录', JSON.stringify(record()))
    const gone = closed(again)
    await again.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.close(), b.id)
    await gone
    check(true, '最后一个窗口关掉，应用退出')
    check(record().windows.length === 1, '最后一个窗口关掉后记录不清空', JSON.stringify(record()))

    // 下次启动只恢复关之前那一个。
    const third = await launch()
    const only = await waitWindows(third, 1)
    await new Promise((done) => setTimeout(done, 1500))
    const final = await windows(third)
    check(
      final.length === 1 && hashOf(only[0].url) === hashOf(b.url),
      '再开只恢复最后留下的那个窗口',
      JSON.stringify(final),
    )
    const finalExit = closed(third)
    await third.evaluate(({ app: electronApp }) => electronApp.quit())
    await finalExit
  }

  // ── 阶段三：记录里的屏幕不在了：落到主屏，大小限制在主屏工作区内 ──
  {
    const app = await launch()
    await waitWindows(app, 1)
    const primary = await display(app)
    const exited = closed(app)
    await app.evaluate(({ app: electronApp }) => electronApp.quit())
    await exited
    // 记录一块不存在的副屏（接在主屏右边），窗口比主屏还大。
    const ghost = {
      id: 987654,
      bounds: { x: primary.bounds.x + primary.bounds.width, y: 0, width: 3840, height: 2160 },
      workArea: { x: primary.bounds.x + primary.bounds.width, y: 0, width: 3840, height: 2160 },
    }
    writeFileSync(
      recordFile,
      JSON.stringify({
        version: 1,
        windows: [
          {
            workspaceId: 'tab-1',
            bounds: {
              x: ghost.workArea.x + 200,
              y: 100,
              width: primary.workArea.width + 600,
              height: primary.workArea.height + 300,
            },
            display: ghost,
            maximized: false,
          },
        ],
      }),
    )
    const next = await launch()
    const [window] = await waitWindows(next, 1)
    await new Promise((done) => setTimeout(done, 1000))
    const [now] = await windows(next)
    const inside =
      now.bounds.x >= primary.workArea.x &&
      now.bounds.y >= primary.workArea.y &&
      now.bounds.x + now.bounds.width <= primary.workArea.x + primary.workArea.width &&
      now.bounds.y + now.bounds.height <= primary.workArea.y + primary.workArea.height
    check(
      Boolean(window) && inside,
      '屏幕不在了：窗口整个落在主屏的工作区里，大小被限制',
      JSON.stringify({ primary: primary.workArea, window: now.bounds }),
    )
    await next.close()
  }
} finally {
  rmSync(userData, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
}

if (failures.length > 0) {
  console.error(`\n${failures.length} 项没过：\n- ${failures.join('\n- ')}`)
  process.exit(1)
}
console.log('\n全部通过')
