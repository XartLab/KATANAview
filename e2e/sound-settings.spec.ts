// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { openApp } from './enter-app'

// 「设置 › 声音」：选套、单独换一个事件、导入自己的音频，刷新以后还在、还放得出来。
// 断言放出去的是录音还是现合成的音、录音有多长；内置录音的长度不写死（文件以后会按原名重新导出）。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

/** 记下页面里起过的每一段录音的时长。 */
async function recordSamples(page: Page) {
  await page.addInitScript(() => {
    const played: number[] = []
    Object.assign(window, { playedSamples: played })
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      played.push(this.buffer?.duration ?? 0)
      return start.apply(this, args)
    }
  })
}
const samples = (page: Page) => page.evaluate(() => (window as unknown as { playedSamples: number[] }).playedSamples)

async function openSoundPage(page: Page) {
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  const dialog = page.getByRole('dialog', { name: '设置' })
  await dialog.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '声音' }).click()
  return dialog
}

/** 单声道 16 位 WAV：0.3 秒静音加 1 秒正弦。 */
function wav(): Buffer {
  const rate = 16_000
  const count = Math.round(rate * 1.3)
  const out = Buffer.alloc(44 + count * 2)
  out.write('RIFF', 0)
  out.writeUInt32LE(36 + count * 2, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(rate, 24)
  out.writeUInt32LE(rate * 2, 28)
  out.writeUInt16LE(2, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(count * 2, 40)
  for (let i = rate * 0.3; i < count; i += 1) {
    out.writeInt16LE(Math.round(20_000 * Math.sin((2 * Math.PI * 660 * i) / rate)), 44 + i * 2)
  }
  return out
}

test('声音页：换套放一段录音，单独换一个事件，导入自己的音频；刷新后都还在', async ({ page }) => {
  await recordSamples(page)
  await openApp(page)
  let dialog = await openSoundPage(page)
  const set = dialog.getByRole('group', { name: '套装' })
  await expect(set.getByRole('button', { name: '木' })).toHaveAttribute('aria-pressed', 'true')

  await set.getByRole('button', { name: '金属' }).click()
  await expect(set.getByRole('button', { name: '金属' })).toHaveAttribute('aria-pressed', 'true')
  // 下单、成交、提醒、拒单、断开五段。
  await expect.poll(async () => (await samples(page)).length).toBe(5)

  const pick = async (event: string, option: string) => {
    await dialog.getByRole('combobox', { name: `${event}的声音` }).click()
    await page.getByRole('option', { name: option, exact: true }).click()
  }
  await pick('数据源断开', '霓虹')
  await expect.poll(async () => (await samples(page)).length).toBe(6)

  const price = dialog.getByRole('combobox', { name: '价格提醒的声音' })
  // 超过 1 MB：说清楚原因，原来的选择不动。
  let chooser = page.waitForEvent('filechooser')
  await pick('价格提醒', '我的音频…')
  await (await chooser).setFiles({ name: 'big.wav', mimeType: 'audio/wav', buffer: Buffer.alloc(1024 * 1024 + 1) })
  await expect(dialog.getByRole('alert')).toHaveText('超过 1 MB，没有导入')
  await expect(price).toHaveText('跟随套装')

  chooser = page.waitForEvent('filechooser')
  await pick('价格提醒', '我的音频…')
  await (await chooser).setFiles({ name: 'ding.wav', mimeType: 'audio/wav', buffer: wav() })
  await expect(price).toHaveText('ding.wav')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  // 导入后立刻放一遍：放的是自己那段（1.3 秒）。
  await expect.poll(async () => (await samples(page)).at(-1)).toBeCloseTo(1.3, 2)

  await page.reload()
  dialog = await openSoundPage(page)
  await expect(dialog.getByRole('group', { name: '套装' }).getByRole('button', { name: '金属' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(dialog.getByRole('combobox', { name: '数据源断开的声音' })).toHaveText('霓虹')
  await expect(dialog.getByRole('combobox', { name: '价格提醒的声音' })).toHaveText('ding.wav')
  await dialog.getByRole('button', { name: '试听价格提醒' }).click()
  await expect.poll(async () => (await samples(page)).at(-1)).toBeCloseTo(1.3, 2)

  await dialog.getByRole('button', { name: '全部跟随套装' }).click()
  await expect(dialog.getByRole('combobox', { name: '数据源断开的声音' })).toHaveText('跟随套装')
  await expect(dialog.getByRole('combobox', { name: '价格提醒的声音' })).toHaveText('跟随套装')
})
