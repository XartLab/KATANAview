import type { HeatCamera } from '@katanaview/chart/gpu'

// 热力图 3D 模式的镜头（规格 #58）。默认从右前上方斜看「现在」：「现在」在画面 85% 处，目标放在它左边一点，
// 偏航约 30°（镜头在右前方）、俯角约 35°。

export const DEFAULT_CAMERA: HeatCamera = { yaw: 0.52, pitch: 0.61, distance: 1.3, target: { x: 0.62, z: 0.5 } }
