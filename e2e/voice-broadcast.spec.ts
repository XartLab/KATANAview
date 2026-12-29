// SPDX-License-Identifier: AGPL-3.0-only
import { test as base, type Page } from '@playwright/test'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'
import { expect, openAndConnect } from './journeys/app'

// 语音播报（#3048）：走完整界面，在「设置 › 声音」打开语音播报、试听；模拟 A 股按时间出涨停 → 炸板 → 回封（测试车道，605990 在
// 10:15 封涨停、10:30 打开、10:45 封回，同 e2e/ashare-watch.spec.ts），播报器念出涨停那一句；涨停那句还没念完时来的炸板与回封
// 排着、合成一句「模拟沪主板回封，另有一条」，提醒里列出这句合并了哪几条。
// 浏览器的 speechSynthesis 换成桩：只记下念了什么、要测试自己喊「念完了」（真的引擎是异步的），这样「念着的时候来了新的」能拿稳。

const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')

/** 北京时间的那一刻（毫秒）；2026-10-22 是周四、交易日。 */
const beijing = (clock: string) => Date.parse(`2026-10-22T${clock}+08:00`)

const test = base.extend<{ lane: Lane }>({
  baseURL: APP_ORIGIN,
  viewport: { width: 1600, height: 900 },
  lane: async ({ page }, use) => {
    const lane = await lanes.create(beijing('10:00'))
    await page.addInitScript((endpoint) => {
      Object.assign(window, {
        katanaDesktop: {
          service: () => Promise.resolve(endpoint),
          onServiceChanged: () => () => {},
          setAppearance: () => {},
        },
      })
    }, lane.endpoint)
    await page.clock.setFixedTime(beijing('10:00'))
    await use(lane)
    await lanes.remove(lane).catch(() => {})
  },
})

type Spoken = { text: string; lang: string; voice: string | null }

/** 换掉 speechSynthesis：念的每一句记进 window.spoken；window.finishSpeech() 让正在念的那句念完。 */
function stubSpeech() {
  type Utterance = {
    text: string
    lang: string
    voice: { voiceURI: string } | null
    rate: number
    volume: number
    onend: (() => void) | null
    onerror: ((event: { error: string }) => void) | null
  }
  const voices = [
    { voiceURI: 'stub-zh', name: 'Stub Chinese', lang: 'zh-CN', localService: true, default: true },
    { voiceURI: 'stub-en', name: 'Stub English', lang: 'en-US', localService: true, default: false },
  ]
  const spoken: { text: string; lang: string; voice: string | null }[] = []
  const queue: Utterance[] = []
  const store = window as unknown as { spoken: typeof spoken; finishSpeech: () => void }
  store.spoken = spoken
  store.finishSpeech = () => queue.shift()?.onend?.()
  class StubUtterance {
    text: string
    lang = ''
    voice: { voiceURI: string } | null = null
    rate = 1
    volume = 1
    onend: (() => void) | null = null
    onerror: ((event: { error: string }) => void) | null = null
    constructor(text = '') {
      this.text = text
    }
  }
  const synth = {
    speak(utterance: Utterance) {
      // 解锁用的空句（音量 0）不算念了什么。
      if (!utterance.text) return
      spoken.push({ text: utterance.text, lang: utterance.lang, voice: utterance.voice?.voiceURI ?? null })
      queue.push(utterance)
    },
    cancel() {
      for (const utterance of queue.splice(0)) utterance.onerror?.({ error: 'interrupted' })
    },
    getVoices: () => voices,
    addEventListener() {},
    removeEventListener() {},
  }
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
  Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: StubUtterance, configurable: true })
}

const spoken = (page: Page) =>
  page.evaluate(() => (window as unknown as { spoken: Spoken[] }).spoken.map((s) => s.text))
const finishSpeech = (page: Page) =>
  page.evaluate(() => (window as unknown as { finishSpeech: () => void }).finishSpeech())

/** 车道的收件箱里这一类异动有几条：在页面里问本机服务（服务认页面的来源），不经页面的播报器。 */
async function inboxCount(page: Page, lane: Lane, title: RegExp) {
  const titles = await page.evaluate(async ({ url, token }) => {
    const response = await fetch(`${url}/inbox?source=cn-watch&limit=50`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    const body = (await response.json()) as { entries?: { title?: string }[] }
    return (body.entries ?? []).map((entry) => entry.title ?? '')
  }, lane.endpoint)
  return titles.filter((text) => title.test(text)).length
}

/** 拨车道与浏览器的钟，等服务把这一类异动写进收件箱。 */
async function advanceTo(page: Page, lane: Lane, clock: string, title: RegExp) {
  await lanes.setTime(lane, beijing(clock))
  await page.clock.setFixedTime(beijing(clock))
  await expect.poll(() => inboxCount(page, lane, title), { timeout: 30_000 }).toBe(1)
}

test('语音播报：设置里打开、试听；A 股涨停念出来，念着时来的炸板与回封合成一句，提醒里列出是哪几条', async ({
  page,
  lane,
}) => {
  test.setTimeout(150_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(stubSpeech)
  let feedReads = 0

  await test.step('1. 连上模拟行情，在「设置 › 声音」打开语音播报并试听。', async () => {
    await openAndConnect(page)
    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByRole('menuitem', { name: '设置…' }).click()
    const dialog = page.getByRole('dialog', { name: '设置' })
    await dialog.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '声音' }).click()
    const group = dialog.getByRole('region', { name: '语音播报' })
    const toggle = group.getByRole('switch', { name: '用语音念提醒' })
    await expect(toggle).not.toBeChecked()
    // 首次成功读取只建立基线，不补念旧消息。拨钟前等页面拿到这一页（#3111）。
    const [first] = await Promise.all([
      page.waitForResponse((res) => res.ok() && /\/inbox\?.*source=cn-watch/.test(res.url())),
      toggle.click(),
    ])
    await expect(toggle).toBeChecked()
    expect(await first.finished()).toBeNull()
    // 只认页面的轮询地址，inboxCount 另发的核对请求不计入。
    page.on('response', (res) => {
      if (res.ok() && res.url() === first.url()) feedReads += 1
    })
    // 自动挑的是中文语音；试听念一句读法示例（代码逐位、价格读到元）。
    await expect(group.getByRole('combobox', { name: '语音' })).toContainText('自动（Stub Chinese）')
    await group.getByRole('button', { name: '试听' }).click()
    await expect.poll(() => spoken(page)).toEqual(['贵州茅台，六零零五一九，涨停，现价一千六百八十八点五零元'])
    await expect(group).toContainText('正在念…')
    await finishSpeech(page)
    await expect(group).toContainText('念完了')
    await dialog.getByRole('button', { name: '完成' }).click()
    await expect(dialog).toHaveCount(0)
  })

  await test.step('2. 10:16 涨停：念出简称、逐位的代码与事件词。', async () => {
    await advanceTo(page, lane, '10:16', /^涨停：/)
    await expect.poll(() => spoken(page), { timeout: 20_000 }).toHaveLength(2)
    expect((await spoken(page))[1]).toMatch(/^模拟沪主板，六零五九九零，涨停/)
  })

  await test.step('3. 涨停那句还没念完，炸板与回封先后来了：排着，念完后合成一句，提醒里列出这句包括哪几条。', async () => {
    await advanceTo(page, lane, '10:31', /^炸板：/)
    await advanceTo(page, lane, '10:46', /^回封：/)
    // 等页面再读一次收件箱（两条都已在里面），它们才排进播报器。
    const seen = feedReads
    await expect.poll(() => feedReads, { timeout: 20_000 }).toBeGreaterThan(seen + 1)
    expect(await spoken(page)).toHaveLength(2)
    await finishSpeech(page)
    await expect.poll(() => spoken(page)).toHaveLength(3)
    expect((await spoken(page))[2]).toBe('模拟沪主板回封，另有一条')
    // A 股异动没有自己的弹出提示：合并时弹一条（同一时刻只有一条），写最近那一句和没单独提示的几条。
    const merged = page.locator('.kc-toasts .kc-toast').filter({ hasText: '语音合并念了' })
    await expect(merged).toHaveCount(1)
    await expect(merged).toContainText('语音合并念了 2 条')
    await expect(merged).toContainText('最近一句是「模拟沪主板回封，另有一条」')
    await expect(merged).toContainText('没有单独提示的：模拟沪主板 回封、模拟沪主板 炸板')
  })

  expect(errors).toEqual([])
})
