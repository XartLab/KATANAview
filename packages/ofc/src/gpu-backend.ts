// gpu-backend.ts —— CERE-353 Phase 3：DrawBackend 的 vgpu 实现。
//
// GPU 吸收 fillRect / strokeRect / 折线 stroke（beginPath/moveTo/lineTo/stroke）以及
// 开帧所需的 setTransform / clearRect。实例化 geometry（triangle-list + stepMode: instance）。
// 未实现的 op（文字、blit、clip、径向渐变、arc/fill 等）转发到内层 Canvas2DBackend，
// 避免 golden / 视觉被 no-op 成空白。Canvas2D 仍是呈现面：GPU 操作双写 2D，保证 clip 与
// 交错文字的合成顺序与今天一致；GPU target 供本叶验收像素。

import {
  draw,
  frame,
  geometry,
  surface,
  target,
  type Draw,
  type Gpu,
  type Surface,
  type Target,
} from "vgpu";
import { Canvas2DBackend, type DrawBackend, type DrawGradient } from "./draw-backend";

type GpuTarget = Target & { destroy(): void };

/**
 * 呈现面：GPU 画进一块离屏 canvas，flushFrame 再把它整块贴到 2D 画布上。
 * 这是 CERE-353 的中间形态——它消掉了被 GPU 吸收那些 op 的 Canvas2D 调用与状态切换，
 * 但每次 flush 仍有一次 drawImage 往返。往返本身由 CERE-355（主画布直接改 WebGPU surface）消除。
 */
export type PresentSurface = {
  canvas: HTMLCanvasElement;
  target: (Surface | Target) & { destroy?(): void; resize?(size: readonly [number, number]): void };
};

/**
 * 建离屏呈现面。没有 document（node 单测、SSR）或 surface 创建失败时返回 null，
 * 此时退回纹理模式：GPU 只画进离屏纹理供像素验收，Canvas2D 仍是唯一可见路径。
 */
function tryCreatePresentSurface(gpu: Gpu, size: readonly [number, number]): PresentSurface | null {
  if (typeof document === "undefined") return null;
  try {
    const canvas = document.createElement("canvas");
    if (!canvas || typeof canvas.getContext !== "function") return null;
    canvas.width = Math.max(1, Math.round(size[0]));
    canvas.height = Math.max(1, Math.round(size[1]));
    const t = surface(gpu, canvas, {
      autoResize: false,
      clearColor: [0, 0, 0, 0],
      label: "KATANAview GpuBackend present",
    }) as PresentSurface["target"];
    return { canvas, target: t };
  } catch {
    return null;
  }
}
type Rgba = readonly [number, number, number, number];
type Affine = readonly [number, number, number, number, number, number];

const MAX_INSTANCES = 16_384;
const FLOATS_PER_INSTANCE = 8;
const UNIT_QUAD = new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]);

const QUAD_SHADER = /* wgsl */ `
struct Params {
  affine: vec4f,
  origin: vec4f,
}

struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) color: vec4f,
}

@group(0) @binding(0) var<uniform> params: Params;

@vertex fn vs_main(
  @location(0) corner: vec2f,
  @location(1) rect: vec4f,
  @location(2) color: vec4f,
) -> VertexOut {
  let pos = vec2f(rect.x + corner.x * rect.z, rect.y + corner.y * rect.w);
  let x = params.affine.x * pos.x + params.affine.z * pos.y + params.origin.x;
  let y = params.affine.y * pos.x + params.affine.w * pos.y + params.origin.y;
  var out: VertexOut;
  out.position = vec4f(
    x / max(params.origin.z, 1.0) * 2.0 - 1.0,
    1.0 - y / max(params.origin.w, 1.0) * 2.0,
    0.0,
    1.0,
  );
  out.color = color;
  return out;
}

@fragment fn fs_main(input: VertexOut) -> @location(0) vec4f {
  return input.color;
}
`;

const LINE_SHADER = /* wgsl */ `
struct Params {
  affine: vec4f,
  origin: vec4f,
  stroke: vec4f,
}

struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) color: vec4f,
}

@group(0) @binding(0) var<uniform> params: Params;

@vertex fn vs_main(
  @builtin(vertex_index) vertexIndex: u32,
  @location(0) endpoints: vec4f,
  @location(1) color: vec4f,
) -> VertexOut {
  let p0 = endpoints.xy;
  let p1 = endpoints.zw;
  let raw = p1 - p0;
  let len = max(length(raw), 1e-6);
  let n = vec2f(-raw.y, raw.x) / len * params.stroke.x * 0.5;
  let corners = array<vec2f, 6>(
    p0 + n, p0 - n, p1 + n,
    p1 + n, p0 - n, p1 - n,
  );
  let pos = corners[vertexIndex];
  let x = params.affine.x * pos.x + params.affine.z * pos.y + params.origin.x;
  let y = params.affine.y * pos.x + params.affine.w * pos.y + params.origin.y;
  var out: VertexOut;
  out.position = vec4f(
    x / max(params.origin.z, 1.0) * 2.0 - 1.0,
    1.0 - y / max(params.origin.w, 1.0) * 2.0,
    0.0,
    1.0,
  );
  out.color = color;
  return out;
}

@fragment fn fs_main(input: VertexOut) -> @location(0) vec4f {
  return input.color;
}
`;

type GpuStyle = {
  transform: Affine;
  fill: Rgba | null;
  stroke: Rgba | null;
  lineWidth: number;
  globalAlpha: number;
  dash: readonly number[];
};

function parseColor(value: unknown): Rgba | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  const hex8 = /^#([\da-f]{8})$/i.exec(text);
  if (hex8) {
    const packed = Number.parseInt(hex8[1], 16);
    return [
      ((packed >> 24) & 255) / 255,
      ((packed >> 16) & 255) / 255,
      ((packed >> 8) & 255) / 255,
      (packed & 255) / 255,
    ];
  }
  const hex = /^#([\da-f]{6})$/i.exec(text);
  if (hex) {
    const packed = Number.parseInt(hex[1], 16);
    return [((packed >> 16) & 255) / 255, ((packed >> 8) & 255) / 255, (packed & 255) / 255, 1];
  }
  const shortHex = /^#([\da-f]{3})$/i.exec(text);
  if (shortHex) {
    const channels = shortHex[1];
    return [
      Number.parseInt(channels[0] + channels[0], 16) / 255,
      Number.parseInt(channels[1] + channels[1], 16) / 255,
      Number.parseInt(channels[2] + channels[2], 16) / 255,
      1,
    ];
  }
  const rgba =
    /^rgba?\(\s*([\d.]+)(%?)\s*[, ]\s*([\d.]+)(%?)\s*[, ]\s*([\d.]+)(%?)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)/i.exec(
      text,
    );
  if (rgba) {
    const alpha = rgba[7] === undefined ? 1 : Number.parseFloat(rgba[7]) / (rgba[8] ? 100 : 1);
    return [
      Number.parseFloat(rgba[1]) / (rgba[2] ? 100 : 255),
      Number.parseFloat(rgba[3]) / (rgba[4] ? 100 : 255),
      Number.parseFloat(rgba[5]) / (rgba[6] ? 100 : 255),
      alpha,
    ];
  }
  return null;
}

function withAlpha(color: Rgba, alpha: number): Rgba {
  return [color[0], color[1], color[2], color[3] * alpha];
}

export type GpuBackendOptions = {
  /**
   * 呈现面工厂。省略时用 tryCreatePresentSurface（浏览器里建离屏 canvas，node 下返回 null）。
   * 显式传入是为了在无 DOM 的环境里也能覆盖「能上屏」这条分支——它与「纹理模式」的行为差别
   * （是否还双写 Canvas2D）正是 CERE-353 的核心，不能只靠浏览器测试覆盖。
   */
  createPresent?: (gpu: Gpu, size: readonly [number, number]) => PresentSurface | null;
};

/** 尝试用已拿到的 vgpu 设备构造 GpuBackend；失败返回 null，调用方继续 Canvas2D。 */
export function tryCreateGpuBackend(
  gpu: Gpu,
  fallback: Canvas2DBackend,
  size: readonly [number, number] = [1, 1],
  options: GpuBackendOptions = {},
): GpuBackend | null {
  try {
    return new GpuBackend(gpu, fallback, size, options);
  } catch (error) {
    // 静默吞掉构造失败会让「GPU 明明可用却一直走 Canvas2D」变成看不见的故障——
    // CERE-375 的第一次采集就栽在这里：两条臂量到同一条路径，数字却看不出异常。
    if (process.env.NODE_ENV !== "production") console.error("[GpuBackend] create failed", error);
    return null;
  }
}

export function isGpuBackend(backend: DrawBackend | null | undefined): backend is GpuBackend {
  return backend instanceof GpuBackend;
}

export function flushDrawBackend(backend: DrawBackend | null | undefined): void {
  if (backend instanceof GpuBackend) backend.flushFrame();
}

export class GpuBackend implements DrawBackend {
  readonly kind = "gpu" as const;

  private readonly gpu: Gpu;
  private readonly fallback: Canvas2DBackend;
  private readonly gpuTarget: GpuTarget;
  /**
   * 离屏呈现面。非空 = GPU 输出能上屏，此时被 GPU 吸收的 op 不再双写 Canvas2D；
   * 为空 = 纹理模式（node 单测、无 document），Canvas2D 仍是唯一可见路径，必须继续双写。
   */
  private readonly present: PresentSurface | null;
  private readonly quadGeo;
  private readonly lineGeo;
  private readonly quadDraw: Draw;
  private readonly lineDraw: Draw;
  private readonly quads = new Float32Array(MAX_INSTANCES * FLOATS_PER_INSTANCE);
  private readonly lines = new Float32Array(MAX_INSTANCES * FLOATS_PER_INSTANCE);
  private quadCount = 0;
  private lineCount = 0;
  private needClear = true;
  private viewport: [number, number];
  private transform: Affine = [1, 0, 0, 1, 0, 0];
  private fillColor: Rgba | null = [0, 0, 0, 1];
  private strokeColor: Rgba | null = [0, 0, 0, 1];
  private strokeWidth = 1;
  private alpha = 1;
  private dash: readonly number[] = [];
  private stack: GpuStyle[] = [];
  private path: Array<{ x: number; y: number } | null> = [];
  private pathGpuable = true;
  private penX = 0;
  private penY = 0;
  private subStartX = 0;
  private subStartY = 0;
  private hasSub = false;
  private disposed = false;
  /** 管线是否已针对当前渲染目标编译过。surface 目标只能在 frame() 内编译，故惰性化 */
  private compiled = false;
  /** 累计提交次数与合成次数。每次合成是一整幅画布的 drawImage，是段粒度过细时的主要成本 */
  private flushes = 0;
  private composites = 0;
  /**
   * 按「是谁终结了这一段 GPU 工作」分类的合成次数。
   * 只有真正有累积实例被冲出去时才计数——连续的文字调用之间没有 GPU 工作，
   * flushFrame 会提前返回，那些不构成新的段。
   * 这张表决定下一步该优化什么：段数是被文字打断的，还是被 clip/blit/渐变打断的。
   */
  private readonly flushReasons: Record<string, number> = Object.create(null);

  constructor(
    gpu: Gpu,
    fallback: Canvas2DBackend,
    size: readonly [number, number],
    options: GpuBackendOptions = {},
  ) {
    this.gpu = gpu;
    this.fallback = fallback;
    this.viewport = [Math.max(1, Math.round(size[0])), Math.max(1, Math.round(size[1]))];
    this.gpuTarget = target(gpu, {
      size: this.viewport,
      format: "rgba8unorm",
      clearColor: [0, 0, 0, 0],
      label: "KATANAview GpuBackend",
    }) as GpuTarget;
    this.present = (options.createPresent ?? tryCreatePresentSurface)(gpu, this.viewport);
    this.quadGeo = geometry(gpu, {
      topology: "triangle-list",
      vertexCount: 6,
      instanceCount: MAX_INSTANCES,
      buffers: [
        { attributes: { corner: "float32x2" }, data: UNIT_QUAD, stepMode: "vertex" },
        {
          attributes: { rect: "float32x4", color: "float32x4" },
          data: this.quads,
          stepMode: "instance",
          stride: FLOATS_PER_INSTANCE * Float32Array.BYTES_PER_ELEMENT,
        },
      ],
      label: "KATANAview GpuBackend quads",
    });
    this.lineGeo = geometry(gpu, {
      topology: "triangle-list",
      vertexCount: 6,
      instanceCount: MAX_INSTANCES,
      buffers: [
        {
          attributes: { endpoints: "float32x4", color: "float32x4" },
          data: this.lines,
          stepMode: "instance",
          stride: FLOATS_PER_INSTANCE * Float32Array.BYTES_PER_ELEMENT,
        },
      ],
      label: "KATANAview GpuBackend lines",
    });
    this.quadDraw = draw(gpu, {
      shader: QUAD_SHADER,
      geometry: this.quadGeo,
      blend: "alpha",
      depth: false,
      set: { params: this.params() },
      label: "KATANAview GpuBackend fillRect",
    });
    this.lineDraw = draw(gpu, {
      shader: LINE_SHADER,
      geometry: this.lineGeo,
      vertices: 6,
      blend: "alpha",
      depth: false,
      set: { params: this.lineParams() },
      label: "KATANAview GpuBackend stroke",
    });
    // 不在这里 compileSync：surface 目标只能在 frame(gpu) 回调内使用，
    // 对它编译会抛 "Surface targets are only available inside frame(gpu)"，
    // 而 tryCreateGpuBackend 的 catch 会把这个异常吞掉，表现为「GPU 可用却一直走 Canvas2D」。
    // 管线改为首帧内惰性编译，见 flushFrame。
  }

  /** 实际渲染目标：能上屏时是离屏 canvas 的 surface，否则是离屏纹理 */
  private get renderTarget(): Target {
    return (this.present?.target as Target | undefined) ?? this.gpuTarget;
  }

  /** GPU 吸收的 op 是否可以不再双写 Canvas2D——只有输出真的上得了屏才成立 */
  private get absorbs(): boolean {
    return this.present !== null;
  }

  /** 累计 flush 次数（每次 = 一次 GPU 提交） */
  get flushCount(): number {
    return this.flushes;
  }

  /** 累计合成次数（每次 = 一整幅画布的 drawImage 往返） */
  get compositeCount(): number {
    return this.composites;
  }

  /** 按终结原因分类的段计数 */
  get flushReasonCounts(): Readonly<Record<string, number>> {
    return { ...this.flushReasons };
  }

  get gpuPixels(): Target {
    return this.renderTarget;
  }

  get fillStyle() {
    return this.fallback.fillStyle;
  }
  set fillStyle(v) {
    this.fallback.fillStyle = v;
    this.fillColor = parseColor(v);
  }
  get strokeStyle() {
    return this.fallback.strokeStyle;
  }
  set strokeStyle(v) {
    this.fallback.strokeStyle = v;
    this.strokeColor = parseColor(v);
  }
  get font() {
    return this.fallback.font;
  }
  set font(v) {
    this.fallback.font = v;
  }
  get textAlign() {
    return this.fallback.textAlign;
  }
  set textAlign(v) {
    this.fallback.textAlign = v;
  }
  get textBaseline() {
    return this.fallback.textBaseline;
  }
  set textBaseline(v) {
    this.fallback.textBaseline = v;
  }
  get lineWidth() {
    return this.fallback.lineWidth;
  }
  set lineWidth(v) {
    this.fallback.lineWidth = v;
    this.strokeWidth = v;
  }
  get lineJoin() {
    return this.fallback.lineJoin;
  }
  set lineJoin(v) {
    this.fallback.lineJoin = v;
  }
  get lineCap() {
    return this.fallback.lineCap;
  }
  set lineCap(v) {
    this.fallback.lineCap = v;
  }
  get globalAlpha() {
    return this.fallback.globalAlpha;
  }
  set globalAlpha(v) {
    this.fallback.globalAlpha = v;
    this.alpha = v;
  }

  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.flushFrame("setTransform");
    this.transform = [a, b, c, d, e, f];
    this.fallback.setTransform(a, b, c, d, e, f);
  }

  clearRect(x: number, y: number, w: number, h: number) {
    this.quadCount = 0;
    this.lineCount = 0;
    this.needClear = true;
    this.fallback.clearRect(x, y, w, h);
    this.flushFrame("clearRect");
  }

  fillRect(x: number, y: number, w: number, h: number) {
    const color = this.fillColor;
    if (color) {
      this.pushQuad(x, y, w, h, withAlpha(color, this.alpha));
      // 上得了屏时 GPU 独占这次填充：这里省下的正是 draw-census 里占各姿态 70%~98% 的
      // 几何类调用，以及与之同量级的 fillStyle 状态切换。
      if (this.absorbs) return;
    }
    // 颜色解析不出来（例如 fillStyle 是渐变对象）或纹理模式：Canvas2D 兜底，绝不丢像素。
    this.fallback.fillRect(x, y, w, h);
  }

  strokeRect(x: number, y: number, w: number, h: number) {
    const color = this.strokeColor;
    if (color) {
      const lw = Math.max(this.strokeWidth, 0);
      const hw = lw / 2;
      const tint = withAlpha(color, this.alpha);
      this.pushQuad(x - hw, y - hw, w + lw, lw, tint);
      this.pushQuad(x - hw, y + h - hw, w + lw, lw, tint);
      this.pushQuad(x - hw, y + hw, lw, Math.max(0, h - lw), tint);
      this.pushQuad(x + w - hw, y + hw, lw, Math.max(0, h - lw), tint);
      if (this.absorbs) return;
    }
    this.fallback.strokeRect(x, y, w, h);
  }

  fillText(text: string, x: number, y: number) {
    this.flushFrame("fillText");
    this.fallback.fillText(text, x, y);
  }

  measureText(text: string) {
    return this.fallback.measureText(text);
  }

  drawImage(image: CanvasImageSource, dx: number, dy: number, dw: number, dh: number) {
    this.flushFrame("drawImage");
    this.fallback.drawImage(image, dx, dy, dw, dh);
  }

  beginPath() {
    this.path = [];
    this.pathGpuable = true;
    this.hasSub = false;
    this.fallback.beginPath();
  }

  moveTo(x: number, y: number) {
    this.path.push(null);
    this.penX = x;
    this.penY = y;
    this.subStartX = x;
    this.subStartY = y;
    this.hasSub = true;
    this.fallback.moveTo(x, y);
  }

  lineTo(x: number, y: number) {
    this.path.push({ x: this.penX, y: this.penY });
    this.path.push({ x, y });
    this.penX = x;
    this.penY = y;
    this.hasSub = true;
    this.fallback.lineTo(x, y);
  }

  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number) {
    this.pathGpuable = false;
    this.fallback.arc(x, y, radius, startAngle, endAngle);
  }

  closePath() {
    if (this.hasSub) {
      this.path.push({ x: this.penX, y: this.penY });
      this.path.push({ x: this.subStartX, y: this.subStartY });
      this.penX = this.subStartX;
      this.penY = this.subStartY;
    }
    this.fallback.closePath();
  }

  rect(x: number, y: number, w: number, h: number) {
    this.pathGpuable = false;
    this.fallback.rect(x, y, w, h);
  }

  clip() {
    this.flushFrame("clip");
    this.pathGpuable = false;
    this.fallback.clip();
  }

  stroke() {
    const color = this.strokeColor;
    // 虚线（dash 非空）与非折线路径（rect/arc 参与过）仍走 Canvas2D——GPU 侧的虚线是 CERE-372 的范围
    if (this.pathGpuable && this.dash.length === 0 && color) {
      const tint = withAlpha(color, this.alpha);
      for (let i = 0; i + 1 < this.path.length; i += 2) {
        const a = this.path[i];
        const b = this.path[i + 1];
        if (!a || !b) continue;
        this.pushLine(a.x, a.y, b.x, b.y, tint);
      }
      if (this.absorbs) return;
    }
    this.fallback.stroke();
  }

  fill() {
    this.flushFrame("fill");
    this.pathGpuable = false;
    this.fallback.fill();
  }

  setLineDash(segments: number[]) {
    this.dash = segments;
    this.fallback.setLineDash(segments);
  }

  save() {
    this.stack.push({
      transform: this.transform,
      fill: this.fillColor,
      stroke: this.strokeColor,
      lineWidth: this.strokeWidth,
      globalAlpha: this.alpha,
      dash: this.dash,
    });
    this.fallback.save();
  }

  restore() {
    const top = this.stack.pop();
    if (top) {
      this.transform = top.transform;
      this.fillColor = top.fill;
      this.strokeColor = top.stroke;
      this.strokeWidth = top.lineWidth;
      this.alpha = top.globalAlpha;
      this.dash = top.dash;
    }
    this.fallback.restore();
  }

  createLinearGradient(x0: number, y0: number, x1: number, y1: number): DrawGradient {
    this.flushFrame("createLinearGradient");
    return this.fallback.createLinearGradient(x0, y0, x1, y1);
  }

  createRadialGradient(
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number,
  ): DrawGradient {
    this.flushFrame("createRadialGradient");
    return this.fallback.createRadialGradient(x0, y0, r0, x1, y1, r1);
  }

  resize(width: number, height: number) {
    const next: [number, number] = [
      Math.max(1, Math.round(width)),
      Math.max(1, Math.round(height)),
    ];
    if (this.viewport[0] === next[0] && this.viewport[1] === next[1]) return;
    this.flushFrame("resize");
    this.viewport = next;
    this.gpuTarget.resize(next);
    if (this.present) {
      this.present.canvas.width = next[0];
      this.present.canvas.height = next[1];
      this.present.target.resize?.(next);
    }
  }

  /**
   * 提交本段累积的实例并（能上屏时）把结果合成回 2D 画布。
   *
   * 一次 flush = 一段连续的 GPU 可吸收调用。文字、clip、渐变、blit 这些仍走 Canvas2D 的 op
   * 会在自己执行前先触发 flush，从而保持与改造前一致的层序。所以每帧的 drawImage 次数等于
   * 「GPU 段与非 GPU 段的交替次数」，不是调用次数：blocks 密集姿态下 footprint 绘制段是
   * 三千多次连续 fillRect，只合成一次；labels 姿态下数字与格子交错，段数会显著变多——
   * 这正是 CERE-354 把足迹数字搬上 glyph atlas 的理由。
   *
   * 呈现模式下每次 flush 都必须清屏：surface 的内容已经贴走了，不清的话下一段会把上一段
   * 连同新内容再贴一遍。纹理模式保持原有的 needClear 语义，因为那里没有贴出动作。
   */
  flushFrame(reason = "manual") {
    if (this.disposed) return;
    if (!this.needClear && this.quadCount === 0 && this.lineCount === 0) return;
    const presenting = this.present !== null;
    const clear = presenting ? true : this.needClear;
    const hadWork = this.quadCount > 0 || this.lineCount > 0;
    if (this.quadCount) this.quadGeo.buffers[1]!.write(this.quads);
    if (this.lineCount) this.lineGeo.buffers[0]!.write(this.lines);
    this.quadDraw.set({ params: this.params() });
    this.lineDraw.set({ params: this.lineParams() });
    const quads = this.quadCount;
    const lines = this.lineCount;
    const dest = this.renderTarget;
    frame(this.gpu, (current) => {
      if (!this.compiled) {
        this.quadDraw.compileSync(dest);
        this.lineDraw.compileSync(dest);
        this.compiled = true;
      }
      current.pass({ target: dest, clear }, (pass) => {
        if (quads) pass.draw(this.quadDraw, { instances: quads });
        if (lines) pass.draw(this.lineDraw, { instances: lines });
      });
    });
    this.flushes += 1;
    if (hadWork) this.flushReasons[reason] = (this.flushReasons[reason] ?? 0) + 1;
    if (this.present && hadWork) this.composite();
    this.quadCount = 0;
    this.lineCount = 0;
    this.needClear = false;
  }

  /**
   * 把离屏 surface 整块贴回 2D 画布。
   * 贴图走 fallback 的 drawImage 而不是内层 ctx，是为了让 Canvas2D 当前的 clip 与
   * globalAlpha 照常生效——GPU 段不感知 clip，合成这一步必须落在 2D 的状态之下。
   * 贴之前把 globalAlpha 归 1：alpha 已经烘进每个实例的颜色里，再乘一次会双重变淡。
   */
  private composite() {
    const present = this.present;
    if (!present) return;
    // viewport 是设备像素（engine 用 canvas.width/height 调 resize），而 2D 上下文此刻带着
    // setTransform(dpr,0,0,dpr,0,0)。drawImage 的目标尺寸走的是变换后的坐标系，
    // 所以要先按当前缩放折回 CSS 像素，否则整幅图会被放大 dpr 倍。
    const [sx, , , sy] = this.transform;
    const w = this.viewport[0] / (Math.abs(sx) > 1e-6 ? Math.abs(sx) : 1);
    const h = this.viewport[1] / (Math.abs(sy) > 1e-6 ? Math.abs(sy) : 1);
    const prevAlpha = this.fallback.globalAlpha;
    try {
      this.fallback.globalAlpha = 1;
      this.fallback.drawImage(present.canvas, 0, 0, w, h);
      this.composites += 1;
    } catch {
      // 合成失败（画布被回收、canvas 尺寸为 0）不应中断整帧：吞掉并让后续 op 继续走 Canvas2D
    } finally {
      this.fallback.globalAlpha = prevAlpha;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.quadCount = 0;
    this.lineCount = 0;
    this.quadGeo.destroy();
    this.lineGeo.destroy();
    this.gpuTarget.destroy();
    this.present?.target.destroy?.();
  }

  private params() {
    const [a, b, c, d, e, f] = this.transform;
    return {
      affine: [a, b, c, d],
      origin: [e, f, this.viewport[0], this.viewport[1]],
    };
  }

  private lineParams() {
    return {
      ...this.params(),
      stroke: [Math.max(this.strokeWidth, 1), 0, 0, 0],
    };
  }

  private pushQuad(x: number, y: number, w: number, h: number, color: Rgba) {
    if (this.quadCount >= MAX_INSTANCES) this.flushFrame("quadOverflow");
    const offset = this.quadCount * FLOATS_PER_INSTANCE;
    this.quads[offset] = x;
    this.quads[offset + 1] = y;
    this.quads[offset + 2] = w;
    this.quads[offset + 3] = h;
    this.quads[offset + 4] = color[0];
    this.quads[offset + 5] = color[1];
    this.quads[offset + 6] = color[2];
    this.quads[offset + 7] = color[3];
    this.quadCount += 1;
  }

  private pushLine(x0: number, y0: number, x1: number, y1: number, color: Rgba) {
    if (this.lineCount >= MAX_INSTANCES) this.flushFrame("lineOverflow");
    const offset = this.lineCount * FLOATS_PER_INSTANCE;
    this.lines[offset] = x0;
    this.lines[offset + 1] = y0;
    this.lines[offset + 2] = x1;
    this.lines[offset + 3] = y1;
    this.lines[offset + 4] = color[0];
    this.lines[offset + 5] = color[1];
    this.lines[offset + 6] = color[2];
    this.lines[offset + 7] = color[3];
    this.lineCount += 1;
  }
}
