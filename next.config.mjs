/** @type {import('next').NextConfig} */
const nextConfig = {
  // 本地 workspace 包（纯 TS 源码），由 Next 直接转译；
  // @ixjb94/indicators（issue #19 指标计算后端）的 package.json "module" 字段指向 src/index.ts
  // 原始源码（该库不预打包 ESM，只有 CJS dist + 裸 TS src），Turbopack 生产构建会按 "module" 优先
  // 尝试直接处理 node_modules 里的 .ts 文件而报 "Unknown module type"——转译清单里加它，
  // 让 Next 用自己的 TS/SWC 转译管线处理这份源码（同 @katana/terminal 的既有解法）。
  transpilePackages: ['@katana/terminal', '@katana/ofc', '@ixjb94/indicators', 'vgpu', '@vgpu/core', '@vgpu/wgsl'],
  allowedDevOrigins: ['127.0.0.1'],
  turbopack: {
    rules: {
      '*.wgsl': {
        loaders: ['@vgpu/wgsl/loader-webpack'],
        as: '*.js',
      },
    },
  },
}

export default nextConfig
