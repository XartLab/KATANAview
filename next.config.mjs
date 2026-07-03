/** @type {import('next').NextConfig} */
const nextConfig = {
  // 本地 workspace 包（纯 TS 源码），由 Next 直接转译
  transpilePackages: ['@katana/terminal'],
}

export default nextConfig
