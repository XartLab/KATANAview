// SPDX-License-Identifier: AGPL-3.0-only
import interLatin from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url'
import monoLatin from '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2?url'
import { GpuStage } from '@katanaview/chart/gpu'
import { applyClockMessage, type ClockMessage } from './connections/clock'
import { setReplay, type ReplayMessage } from './connections/sources/replay'
import { reportWorkerErrors } from './logging/worker-errors'
import { reportFeedTraffic } from './connections/sources/feed-traffic'
import { applyServiceMessage, type ServiceMessage } from './connections/sources/service-feeds'
import { sourceById } from './connections/sources/sources'
import { cappedFrames } from './panels/kit/market/frame-cap'
import { frameCap, setDisplay, type DisplayMessage } from './panels/kit/paint/display'
import { createPaintHost } from './panels/kit/paint/paint-host'
import type { FromPaint, ToPaint } from './panels/kit/paint/paint-protocol'
import { PaintScheduler } from './panels/kit/paint/paint-scheduler'
import {
  WorkerAccelBridge,
  type WorkerAccelControlMessage,
  type WorkerAccelOutbound,
} from './panels/kit/paint/worker-accel-bridge'
import { PAINTERS } from './painters'
import { setDisplayZone, type ZoneMessage } from './time/current'

// 画图 Worker 的入口（图表包决策记录 0006 第二轮）：DOM、磁带这类 Canvas2D 面板的画布交到这里画，行情也在这里收；
// 主线程卡顿时，靠数据推着走的帧（新成交、盘口变化）照常出。主线程由 main.tsx 建这个 Worker，经 panels/kit/paint/paint-client 说话。
// Worker 里唯一的 GPU 上下文也在这里（热力图的热力与气泡）：画家画一层，画完拷进它自己的画布。

type PaintInbound =
  | ToPaint
  | ReplayMessage
  | ServiceMessage
  | ZoneMessage
  | ClockMessage
  | CrashMessage
  | DisplayMessage
  | WorkerAccelControlMessage

type PaintOutbound = FromPaint | WorkerAccelOutbound

/** 开发用：见下面 onmessage。 */
type CrashMessage = { type: 'crash'; message: string }

function postToMain(message: PaintOutbound, transfer?: Transferable[]): void {
  Reflect.apply(self.postMessage, self, transfer ? [message, transfer] : [message])
}

function getWorkerFonts(): FontFaceSet | null {
  if ('fonts' in self) {
    const candidate: unknown = self.fonts
    if (candidate && typeof candidate === 'object' && 'add' in candidate) {
      return candidate as FontFaceSet
    }
  }
  return null
}

reportWorkerErrors('paint')
reportFeedTraffic('paint')

const accel = new WorkerAccelBridge(
  'paint',
  (envelope, transfer) => postToMain(envelope, transfer),
  (telemetry) => postToMain(telemetry),
)

// 专用 Worker 有 requestAnimationFrame（Chrome、Firefox、Safari 16.4 起）：帧跟着屏幕刷新走，上限照「设置 › 渲染」（frame-cap.ts）。
// 没有就退到 16ms 定时器（不知道屏幕刷新率，按 60 帧出）。
const frame =
  typeof self.requestAnimationFrame === 'function'
    ? cappedFrames((callback) => self.requestAnimationFrame(callback), frameCap)
    : (callback: () => void) => {
        setTimeout(callback, 16)
      }

const scheduler = new PaintScheduler(frame, () => performance.now())
const host = createPaintHost({
  painters: PAINTERS,
  source: (id) => {
    const source = sourceById(id)
    return source && { feed: source.feed(), now: source.now }
  },
  scheduler,
  post: (message) => {
    const t0 = performance.now()
    postToMain(message)
    accel.telemetry.record('transfer', performance.now() - t0)
  },
  stage: (onReady, onError) => new GpuStage(onReady, onError, false, { backend: accel.getGpuBackend() }),
  now: () => performance.now(),
})

// Worker 看不到页面用 CSS 加载的字体，Inter 要在这里再加载一次（面板画的只有数字与拉丁字母，拉丁子集就够）。
// 加载完之前用后备字体画，加载完全部重画一遍。
// 热力图的坐标轴用等宽数字（JetBrains Mono，照 ATAS Web），也在这里加载。
const inter = new FontFace('Inter Variable', `url(${interLatin}) format('woff2-variations')`, { weight: '100 900' })
const mono = new FontFace('JetBrains Mono', `url(${monoLatin}) format('woff2')`, { weight: '400' })
const workerFonts = getWorkerFonts()
if (workerFonts) {
  for (const face of [inter, mono]) {
    workerFonts.add(face)
    face.load().then(
      () => host.invalidateAll(),
      () => {
        // Fallback system font remains active if webfont fails to load
      },
    )
  }
}

// 回放变了（main.tsx 发来）：这个线程里的回放时钟跟着改，回放数据源按它出数。
// 本机服务的地址和数据源清单（main.tsx 发来）：经服务的数据源在这个线程里自己连服务、自己收行情。
self.addEventListener('message', (event: MessageEvent) => {
  const data = event.data as PaintInbound
  if (accel.handleControl(data)) return
  if (data.type === 'replay') setReplay(data.replay)
  else if (data.type === 'clock') applyClockMessage(data)
  else if (data.type === 'service') applyServiceMessage(data)
  // 显示时区变了（main.tsx 发来）：这个线程里的镜像跟着改，画家里写时间的地方全部重画。
  else if (data.type === 'zone') {
    setDisplayZone(data.zone)
    host.invalidateAll()
  } else if (data.type === 'display') {
    setDisplay(data)
    host.invalidateAll()
  }
  // 开发用（#748）：让这个 Worker 抛一个没人接的错，测日志面板收得到 Worker 里的错。正式构建里没有。
  else if (data.type === 'crash') {
    if (import.meta.env.DEV) throw new Error(data.message)
  } else host.handle(data)
})
