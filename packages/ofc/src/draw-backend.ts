// draw-backend.ts —— 引擎实际用到的 2D 绘制表面（CERE-352 / CERE-353）。
//
// 只收录 engine.draw() / render/* / paint / drawings 的真实调用：rect / stroke / path /
// text / blit / state，外加 Large Trades 3D 的 createRadialGradient。
//
// Canvas2DBackend 薄转发到 CanvasRenderingContext2D。GpuBackend（gpu-backend.ts）在
// WebGPU/vgpu 可用时吸收 fillRect/strokeRect/折线，其余 op 仍走本类，避免文字空白。

/** 渐变：图表背景与 Large Trades 3D 只调用 addColorStop */
export type DrawGradient = {
  addColorStop(offset: number, color: string): void;
};

export interface DrawBackend {
  fillStyle: CanvasRenderingContext2D["fillStyle"];
  strokeStyle: CanvasRenderingContext2D["strokeStyle"];
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  lineWidth: number;
  lineJoin: CanvasLineJoin;
  lineCap: CanvasLineCap;
  globalAlpha: number;

  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
  drawImage(image: CanvasImageSource, dx: number, dy: number, dw: number, dh: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number): void;
  closePath(): void;
  rect(x: number, y: number, w: number, h: number): void;
  clip(): void;
  stroke(): void;
  fill(): void;
  setLineDash(segments: number[]): void;
  save(): void;
  restore(): void;
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): DrawGradient;
  createRadialGradient(
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number,
  ): DrawGradient;
}

/** 生产后端：把 DrawBackend 逐方法转到 CanvasRenderingContext2D，像素与顺序不变 */
export class Canvas2DBackend implements DrawBackend {
  constructor(private readonly ctx: CanvasRenderingContext2D) {}

  get fillStyle() {
    return this.ctx.fillStyle;
  }
  set fillStyle(v) {
    this.ctx.fillStyle = v;
  }
  get strokeStyle() {
    return this.ctx.strokeStyle;
  }
  set strokeStyle(v) {
    this.ctx.strokeStyle = v;
  }
  get font() {
    return this.ctx.font;
  }
  set font(v) {
    this.ctx.font = v;
  }
  get textAlign() {
    return this.ctx.textAlign;
  }
  set textAlign(v) {
    this.ctx.textAlign = v;
  }
  get textBaseline() {
    return this.ctx.textBaseline;
  }
  set textBaseline(v) {
    this.ctx.textBaseline = v;
  }
  get lineWidth() {
    return this.ctx.lineWidth;
  }
  set lineWidth(v) {
    this.ctx.lineWidth = v;
  }
  get lineJoin() {
    return this.ctx.lineJoin;
  }
  set lineJoin(v) {
    this.ctx.lineJoin = v;
  }
  get lineCap() {
    return this.ctx.lineCap;
  }
  set lineCap(v) {
    this.ctx.lineCap = v;
  }
  get globalAlpha() {
    return this.ctx.globalAlpha;
  }
  set globalAlpha(v) {
    this.ctx.globalAlpha = v;
  }

  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.ctx.setTransform(a, b, c, d, e, f);
  }
  clearRect(x: number, y: number, w: number, h: number) {
    this.ctx.clearRect(x, y, w, h);
  }
  fillRect(x: number, y: number, w: number, h: number) {
    this.ctx.fillRect(x, y, w, h);
  }
  strokeRect(x: number, y: number, w: number, h: number) {
    this.ctx.strokeRect(x, y, w, h);
  }
  fillText(text: string, x: number, y: number) {
    this.ctx.fillText(text, x, y);
  }
  measureText(text: string) {
    return this.ctx.measureText(text);
  }
  drawImage(image: CanvasImageSource, dx: number, dy: number, dw: number, dh: number) {
    this.ctx.drawImage(image, dx, dy, dw, dh);
  }
  beginPath() {
    this.ctx.beginPath();
  }
  moveTo(x: number, y: number) {
    this.ctx.moveTo(x, y);
  }
  lineTo(x: number, y: number) {
    this.ctx.lineTo(x, y);
  }
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number) {
    this.ctx.arc(x, y, radius, startAngle, endAngle);
  }
  closePath() {
    this.ctx.closePath();
  }
  rect(x: number, y: number, w: number, h: number) {
    this.ctx.rect(x, y, w, h);
  }
  clip() {
    this.ctx.clip();
  }
  stroke() {
    this.ctx.stroke();
  }
  fill() {
    this.ctx.fill();
  }
  setLineDash(segments: number[]) {
    this.ctx.setLineDash(segments);
  }
  save() {
    this.ctx.save();
  }
  restore() {
    this.ctx.restore();
  }
  createLinearGradient(x0: number, y0: number, x1: number, y1: number) {
    return this.ctx.createLinearGradient(x0, y0, x1, y1);
  }
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number) {
    return this.ctx.createRadialGradient(x0, y0, r0, x1, y1, r1);
  }
}
