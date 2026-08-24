<template>
  <div class="showcase">
    <header class="showcase-header">
      <div>
        <p class="eyebrow">KLINE COMPONENT LIBRARY</p>
        <h1>组件库预览</h1>
        <p class="subtitle">独立预览 ControlBar、HeatmapSlider、DrawingToolbar 和 ChartView</p>
      </div>
      <a class="back-link" href="/">打开实时模拟盘 →</a>
    </header>

    <section class="component-card control-card">
      <div class="card-heading">
        <div>
          <span class="component-tag">ControlBar.vue</span>
          <h2>行情控制栏</h2>
        </div>
        <span class="event-note">{{ lastEvent }}</span>
      </div>
      <ControlBar
        :exchanges="exchanges"
        :connected="true"
        :chart-type="chartType"
        :volume-on="volumeOn"
        :rsi-on="rsiOn"
        :oi-on="oiOn"
        :alpha-trend-on="alphaTrendOn"
        :stats="stats"
        @subscribe="onSubscribe"
        @chart-type="chartType = $event"
        @toggle-volume="volumeOn = !volumeOn"
        @toggle-rsi="rsiOn = !rsiOn"
        @toggle-oi="oiOn = !oiOn"
        @toggle-alpha-trend="alphaTrendOn = !alphaTrendOn"
      />
    </section>

    <div class="preview-grid">
      <section class="component-card toolbar-card">
        <div class="card-heading">
          <div>
            <span class="component-tag">DrawingToolbar.vue</span>
            <h2>绘图工具栏</h2>
          </div>
          <span class="tool-state">{{ activeTool || '选择工具' }}</span>
        </div>
        <div class="toolbar-stage">
          <DrawingToolbar
            :active-tool="activeTool"
            @draw="selectTool"
            @cancel="activeTool = null"
            @delete-selected="lastEvent = 'deleteSelected'"
            @clear-all="lastEvent = 'clearAll'"
          />
          <div class="toolbar-help">点击左侧工具，观察 active 状态和事件反馈</div>
        </div>
      </section>

      <section class="component-card slider-card">
        <div class="card-heading">
          <div>
            <span class="component-tag">HeatmapSlider.vue</span>
            <h2>热图强度控制</h2>
          </div>
          <span class="tool-state">{{ heatmapRangeLabel }}</span>
        </div>
        <HeatmapSlider :bridge="fakeChart.bridge.value" />
        <div class="heatmap-preview">
          <div v-for="(color, i) in heatmapSwatches" :key="i" :style="{ background: color }" />
        </div>
        <p class="helper-copy">拖动滑块会调用 <code>bridge.setHeatmapRange()</code></p>
      </section>
    </div>

    <section class="component-card chart-card">
      <div class="card-heading">
        <div>
          <span class="component-tag">ChartView.vue</span>
          <h2>Canvas 图表容器</h2>
        </div>
        <span class="tool-state">ResizeObserver + Canvas</span>
      </div>
      <div class="chart-preview">
        <ChartView :chart="fakeChart" />
        <div class="chart-overlay-title">BTCUSDT · MOCK PREVIEW</div>
        <div class="chart-overlay-price">70,555.89</div>
      </div>
    </section>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import ChartView from './components/ChartView.vue'
import ControlBar from './components/ControlBar.vue'
import DrawingToolbar from './components/DrawingToolbar.vue'
import HeatmapSlider from './components/HeatmapSlider.vue'

const exchanges = [
  { id: 'binance', name: 'Binance', symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] },
  { id: 'bybit', name: 'Bybit', symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] },
]

const chartType = ref(0)
const volumeOn = ref(true)
const rsiOn = ref(true)
const oiOn = ref(true)
const alphaTrendOn = ref(true)
const activeTool = ref(null)
const lastEvent = ref('等待组件事件')
const stats = ref({ trades: 12480, depthUpdates: 860, tps: 42 })
const heatmapMax = ref(100)

const heatmapSwatches = ['#162b45', '#1f5370', '#2d8a87', '#54bd72', '#e3c84b', '#f26b52']
const heatmapRangeLabel = computed(() => `0 – ${heatmapMax.value.toFixed(0)}`)

function onSubscribe(exchange, symbol) {
  lastEvent.value = `subscribe: ${exchange}/${symbol}`
}

function selectTool(tool) {
  activeTool.value = activeTool.value === tool ? null : tool
  lastEvent.value = activeTool.value ? `draw: ${activeTool.value}` : 'drawing cancelled'
}

const fakeBridge = {
  getHeatmapDataRange() {
    return { min: 0, max: 100 }
  },
  setHeatmapRange(min, max) {
    heatmapMax.value = max
  },
  resize() {
    drawFakeChart(fakeCanvas)
  },
}

const fakeCanvas = { value: null }
const fakeChart = {
  bridge: { value: fakeBridge },
  async init(canvas) {
    fakeCanvas.value = canvas
    drawFakeChart(fakeCanvas)
  },
}

function drawFakeChart(holder) {
  const canvas = holder.value
  if (!canvas) return
  const rect = canvas.getBoundingClientRect()
  const dpr = window.devicePixelRatio || 1
  const width = Math.max(320, Math.floor(rect.width))
  const height = Math.max(220, Math.floor(rect.height))
  canvas.width = width * dpr
  canvas.height = height * dpr
  const ctx = canvas.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)

  const gradient = ctx.createLinearGradient(0, 0, 0, height)
  gradient.addColorStop(0, '#101d2d')
  gradient.addColorStop(1, '#0b111a')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, width, height)

  const left = 44
  const right = width - 54
  const top = 24
  const bottom = height - 28
  const chartWidth = right - left
  const chartHeight = bottom - top
  const minPrice = 66_500
  const maxPrice = 73_500
  const y = price => top + ((maxPrice - price) / (maxPrice - minPrice)) * chartHeight

  ctx.strokeStyle = 'rgba(139, 148, 158, .16)'
  ctx.lineWidth = 1
  for (let i = 0; i <= 6; i++) {
    const gy = top + chartHeight * i / 6
    ctx.beginPath(); ctx.moveTo(left, gy); ctx.lineTo(right, gy); ctx.stroke()
  }
  for (let i = 0; i <= 8; i++) {
    const gx = left + chartWidth * i / 8
    ctx.beginPath(); ctx.moveTo(gx, top); ctx.lineTo(gx, bottom); ctx.stroke()
  }

  for (let i = 0; i < 92; i++) {
    const x = left + (i + 0.5) * chartWidth / 92
    const wave = Math.sin(i / 8) * 850 + Math.sin(i / 19) * 480
    const close = 70_000 + wave
    const spread = 140 + Math.abs(Math.sin(i * 2.1)) * 130
    const open = close - Math.sin(i * 1.7) * 180
    const high = Math.max(open, close) + spread
    const low = Math.min(open, close) - spread
    const up = close >= open
    const color = up ? '#26a69a' : '#ef5350'
    const candleWidth = Math.max(3, chartWidth / 92 * 0.62)

    ctx.strokeStyle = color
    ctx.fillStyle = color
    ctx.beginPath(); ctx.moveTo(x, y(high)); ctx.lineTo(x, y(low)); ctx.stroke()
    const bodyTop = y(Math.max(open, close))
    const bodyHeight = Math.max(2, Math.abs(y(open) - y(close)))
    ctx.globalAlpha = 0.9
    ctx.fillRect(x - candleWidth / 2, bodyTop, candleWidth, bodyHeight)
    ctx.globalAlpha = 1

    if (i % 2 === 0) {
      const heat = Math.abs(Math.sin(i / 5))
      ctx.fillStyle = `rgba(44, ${90 + Math.floor(120 * heat)}, 140, ${0.06 + heat * 0.12})`
      ctx.fillRect(x - candleWidth * 1.8, y(close) - 8, candleWidth * 3.6, 16)
    }
  }

  ctx.strokeStyle = '#b980ff'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  for (let i = 0; i < 92; i++) {
    const x = left + (i + 0.5) * chartWidth / 92
    const value = 70_000 + Math.sin(i / 8 - 0.8) * 850 + Math.sin(i / 19 - 0.8) * 480 - 250
    i === 0 ? ctx.moveTo(x, y(value)) : ctx.lineTo(x, y(value))
  }
  ctx.stroke()

  ctx.fillStyle = '#8b949e'
  ctx.font = '10px Inter, sans-serif'
  for (let i = 0; i <= 6; i++) {
    const value = maxPrice - (maxPrice - minPrice) * i / 6
    ctx.fillText(value.toFixed(0), right + 8, y(value) + 3)
  }
}
</script>

<style scoped>
.showcase {
  min-height: 100vh;
  padding: 34px;
  color: #e6edf3;
  background: #0d1117;
  font-family: Inter, -apple-system, BlinkMacSystemFont, sans-serif;
}
.showcase-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
  max-width: 1500px;
  margin: 0 auto 24px;
}
.eyebrow, .component-tag {
  color: #58a6ff;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: .12em;
  text-transform: uppercase;
}
h1 { margin: 7px 0 4px; font-size: 32px; }
h2 { margin: 6px 0 0; font-size: 17px; }
.subtitle, .helper-copy { color: #8b949e; font-size: 13px; }
.back-link { color: #58a6ff; font-size: 13px; text-decoration: none; }
.component-card {
  max-width: 1500px;
  margin: 0 auto 18px;
  padding: 18px;
  border: 1px solid #21262d;
  border-radius: 12px;
  background: #161b22;
  box-shadow: 0 18px 45px rgba(0,0,0,.16);
}
.card-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
}
.event-note, .tool-state { color: #8b949e; font-size: 12px; font-variant-numeric: tabular-nums; }
.control-card { padding: 0; overflow: hidden; }
.control-card .card-heading { padding: 18px 18px 0; }
.preview-grid { display: grid; grid-template-columns: minmax(280px, .8fr) minmax(420px, 1.2fr); gap: 18px; max-width: 1500px; margin: 0 auto; }
.toolbar-card, .slider-card { margin-bottom: 0; }
.toolbar-stage { display: flex; min-height: 270px; border: 1px solid #21262d; border-radius: 8px; overflow: hidden; background: #0d1117; }
.toolbar-help { align-self: center; padding: 18px; color: #8b949e; font-size: 13px; }
.slider-card :deep(.heatmap-bar) { margin: 10px -18px 0; border-top: 1px solid #21262d; }
.heatmap-preview { display: flex; height: 150px; margin-top: 22px; border-radius: 8px; overflow: hidden; }
.heatmap-preview div { flex: 1; }
.chart-card { margin-top: 18px; }
.chart-preview { position: relative; height: 430px; overflow: hidden; border: 1px solid #21262d; border-radius: 8px; }
.chart-overlay-title, .chart-overlay-price { position: absolute; pointer-events: none; }
.chart-overlay-title { top: 12px; left: 14px; color: #8b949e; font-size: 11px; letter-spacing: .08em; }
.chart-overlay-price { top: 12px; right: 14px; color: #26a69a; font-size: 12px; font-variant-numeric: tabular-nums; }
code { color: #79c0ff; }
@media (max-width: 900px) {
  .showcase { padding: 18px; }
  .showcase-header { align-items: flex-start; flex-direction: column; }
  .preview-grid { grid-template-columns: 1fr; }
}
</style>
