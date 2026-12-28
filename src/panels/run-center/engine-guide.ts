// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '../../i18n/i18n'

/** 用户文档：外部引擎怎么启动、头上几种说法是什么意思、怎么建策略实例（docs/user/engine.md；锚点是中文标题，写成百分号编码，代码里不放中文字面量）。 */
const ENGINE_DOC_URL = 'https://github.com/XartLab/KATANAview/blob/main/docs/user/engine.md'
/** 头上「怎么启动」「怎么配」打开应用内帮助的同一篇：点下去界面里立刻看得到、离线也能看（外链在桌面版交给系统浏览器，应用里没有任何变化，#3324）。
 *  锚点跟着界面语言：中文界面读 docs/user/engine.md，其余读 docs/user/en/engine.md，两篇标题不同。 */
const engineHelp = (chinese: string, english: string) =>
  `help:engine#${i18n.locale.startsWith('zh') ? decodeURIComponent(chinese) : english}`
export const engineStartHelp = () => engineHelp('%E6%80%8E%E4%B9%88%E5%90%AF%E5%8A%A8', 'how-to-start')
export const engineConfigHelp = () =>
  engineHelp(
    '%E5%A4%B4%E4%B8%8A%E9%82%A3%E4%B8%80%E8%A1%8C%E6%98%AF%E5%93%AA%E7%A7%8D%E6%83%85%E5%86%B5',
    'what-the-line-at-the-top-means',
  )
export const engineSignalHelp = () =>
  engineHelp('%E4%BF%A1%E5%8F%B7%E6%96%87%E4%BB%B6%E6%80%8E%E4%B9%88%E6%94%BE', 'signal-files')
export const ENGINE_CREATE_URL = `${ENGINE_DOC_URL}#%E6%80%8E%E4%B9%88%E5%BB%BA%E4%B8%80%E4%B8%AA%E7%AD%96%E7%95%A5%E5%AE%9E%E4%BE%8B`
