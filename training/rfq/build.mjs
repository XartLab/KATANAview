// SPDX-License-Identifier: AGPL-3.0-only
import { build } from 'vite'
import { offlineMonitor } from './offline-monitor.ts'
import { lingui } from '@lingui/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { appVersionDefine } from '../../scripts/app-version-define.ts'
import { messageClassesPlugin } from '../../scripts/message-classes-plugin.ts'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'

const root = fileURLToPath(new URL('.', import.meta.url))
export async function buildDesk(outDir, preview = false) {
  await build({
    configFile: false,
    define: appVersionDefine,
    // 仅训练入口换装面板包，不更改应用的正式 profile，也不装载本机服务发现插件。
    plugins: [
      offlineMonitor('training'),
      {
        name: 'rfq-training-profile',
        enforce: 'pre',
        resolveId(id, importer) {
          if (id === '@web3icons/react/dynamic' || id === 'virtual:asset-names') return '\0training:' + id
          if (id === './packs/profile' && importer?.endsWith('/src/panels/registry.ts')) return join(root, 'profile.ts')
        },
        // 只有询价和日志。图标走 AssetIcon 的字母兜底，沿用中文源目录。训练场不提供脚本执行环境。
        load(id) {
          if (id === '\0training:virtual:asset-names') return 'export const names = {}'
          if (id === '\0training:@web3icons/react/dynamic') return 'export const TokenIcon = props => props.fallback'
          if (id.endsWith('/src/i18n/builtin-catalogs.ts')) {
            return [
              "import { messages as shell } from './locales/zh-CN.po'",
              "import { messages as kit } from '../panels/kit/locales/zh-CN.po'",
              "import { messages as logs } from '../panels/logs/locales/zh-CN.po'",
              'export const sourceCatalog = {...shell, ...kit, ...logs}',
              'export const loadEnglishCatalog = async () => ({})',
            ].join('\n')
          }
          if (id.endsWith('/src/analysis/script/client.ts')) {
            return "export function runInWorker(){ throw new Error('Scripts unavailable in training') }"
          }
          if (id.endsWith('/src/analysis/pine/client.ts')) {
            return "export function runPine(){ throw new Error('Pine unavailable in training') }; export { runPine as pineSymbol, runPine as pineSessionStats }"
          }
        },
        transform(code, id) {
          // 未启用帮助库或提示音，避免 Vite glob 将它们复制到训练构建目录。
          if (id.endsWith('/src/panels/kit/alerts/sound-clips.ts') || id.endsWith('/src/panels/help/help-docs.ts')) {
            return code.replace(/import\.meta\.glob<string>\([^\n]+\)/g, '({})')
          }
        },
        generateBundle(_opts, files) {
          for (const name of Object.keys(files))
            if (/\.(mp3|ogg|wav|wasm)$/.test(name)) this.error('Unexpected training asset: ' + name)
        },
      },
      react(),
      tailwindcss(),
      lingui({ macroTransform: true }),
      messageClassesPlugin(),
    ],
    worker: {
      format: 'es',
      plugins: () => [lingui({ macroTransform: true }), messageClassesPlugin()],
    },
    root,
    envFile: false,
    publicDir: false,
    logLevel: 'error',
    base: './',
    mode: preview ? 'rfq-preview' : 'rfq-local',
    build: {
      outDir,
      target: 'es2022',
      emptyOutDir: outDir === join(root, 'dist', preview ? 'preview' : 'local'),
      assetsInlineLimit: 0,
    },
  })
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const preview = process.argv.includes('--preview')
  await buildDesk(join(root, 'dist', preview ? 'preview' : 'local'), preview)
}
