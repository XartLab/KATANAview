import base from './playwright.config.ts'
export default {
  ...base,
  use: { ...base.use, channel: 'chrome' },
  projects: base.projects?.map((p) => ({ ...p, use: { ...p.use, channel: 'chrome' } })),
}
