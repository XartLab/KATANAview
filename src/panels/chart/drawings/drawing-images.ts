// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT）src/window/drawings/image-store.ts，取自 28b5ede（2026-10-22）改写：
// 图片图形的文件怎么存与怎么读。OpenTrader 把文件存在应用数据目录（Rust 命令，按内容哈希命名），图形里只记文件名；
// 我们没有这个目录，图片存成 data URL 放进图形的 image.name 随画图一起存进面板（按品种存的绘图存档），读时从 data URL 解出来。
// 存档整个面板只有 MAX_DRAWINGS_BYTES，所以大图先缩小重新编码，装不下的拒收。限制写在 PR #1038 里。
import { t } from '@lingui/core/macro'
import { cacheImage, setImageReader } from '@katanaview/chart'
import { MAX_DRAWINGS_BYTES } from '../../kit/config'

/** 上游（TradingView）的限制：JPG、PNG 或 WEBP，文件 2MB 以内，边长不超过 2000。 */
export const IMAGE_TYPES: Readonly<Record<string, true>> = { 'image/png': true, 'image/jpeg': true, 'image/webp': true }
export const IMAGE_MAX_BYTES = 2_000_000
export const IMAGE_MAX_SIDE = 2000
/** 一张图存成 data URL 后最多多少个字符（约 110KB 的图）：再大的先缩小重新编码，缩到这么大还装不下就拒收。 */
export const IMAGE_STORE_MAX = 150_000
/** 图形其余的 JSON（点、样式、逗号）留的余量。 */
const SHAPE_SLACK = 2_000

/** 面板的绘图存档里还能放多少个字符的图片：不超过单张上限，也不超过存档剩下的地方。 */
export function imageBudget(stored: unknown, limit: number = MAX_DRAWINGS_BYTES): number {
  const used = JSON.stringify(stored ?? {}).length
  return Math.max(0, Math.min(IMAGE_STORE_MAX, limit - used - SHAPE_SLACK))
}

/** 选的文件能不能收（类型、大小）；不能就返回给用户看的原因。 */
export function imageFileProblem(file: { type: string; size: number }): string | null {
  if (!IMAGE_TYPES[file.type]) return t`请用 JPG、PNG 或 WEBP 图片`
  if (file.size > IMAGE_MAX_BYTES) return t`图片超过 2MB`
  return null
}

const DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/

/** 图形里记的图片名（data URL）解成文件；不是我们存的格式就读不出（图形会被删）。 */
export function dataUrlBlob(name: string): Blob {
  const match = DATA_URL.exec(name)
  if (!match) throw new Error('不是图片 data URL')
  const bytes = Uint8Array.from(atob(match[2]), (char) => char.charCodeAt(0))
  return new Blob([bytes], { type: match[1] })
}

setImageReader((name) => Promise.resolve().then(() => dataUrlBlob(name)))

export type Picture = { name: string; width: number; height: number; url: string }

const load = (url: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error(t`读不出这张图片`))
    image.src = url
  })

const read = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () =>
      typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error(t`读不出这张图片`))
    reader.onerror = () => reject(new Error(t`读不出这张图片`))
    reader.readAsDataURL(file)
  })

/** 缩小的几档（按边长的比例）。 */
const SCALES = [1, 0.75, 0.5, 0.35, 0.25, 0.15]

/**
 * 把选的文件变成能存的图片：先查类型、大小和边长，data URL 装得下 maxChars 就原样存，装不下就缩小重新编码（WEBP，
 * 浏览器编不出 WEBP 时退到 JPEG），缩到最小还装不下就抛错。成功后放进图表包的图片缓存，图上马上能画。
 */
export async function pickPicture(file: File, maxChars: number): Promise<Picture> {
  const problem = imageFileProblem(file)
  if (problem) throw new Error(problem)
  const source = await read(file)
  const image = await load(source)
  if (image.naturalWidth > IMAGE_MAX_SIDE || image.naturalHeight > IMAGE_MAX_SIDE)
    throw new Error(t`图片超过 2000×2000`)
  let name = source
  let width = image.naturalWidth
  let height = image.naturalHeight
  if (name.length > maxChars) {
    name = ''
    for (const scale of SCALES) {
      const w = Math.max(1, Math.round(image.naturalWidth * scale))
      const h = Math.max(1, Math.round(image.naturalHeight * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const context = canvas.getContext('2d')
      if (!context) break
      context.drawImage(image, 0, 0, w, h)
      let encoded = canvas.toDataURL('image/webp', 0.85)
      if (!encoded.startsWith('data:image/webp')) {
        // 没有透明通道的 JPEG：垫一层白底。
        context.globalCompositeOperation = 'destination-over'
        context.fillStyle = '#fff'
        context.fillRect(0, 0, w, h)
        encoded = canvas.toDataURL('image/jpeg', 0.85)
      }
      if (encoded.length <= maxChars) {
        name = encoded
        width = w
        height = h
        break
      }
    }
    if (name === '') throw new Error(t`图片太大，这个面板的画图存档装不下`)
  }
  cacheImage(name, { url: name, width, height })
  return { name, width, height, url: name }
}
