// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { renderProblem, type Problem } from '../i18n/problem'
import {
  checkTemplate,
  checkWebUrl,
  DEFAULT_ZOOM,
  embedZoomText,
  EMPTY_WEB_PARAMS,
  fillWebUrl,
  MAX_WEB_URL,
  placeholdersIn,
  readEmbedZoom,
  readWebParams,
  stepZoom,
  WEB_PRESETS,
  webParamsText,
  webTarget,
  type WebEnv,
} from './web-page'

beforeAll(() => activateLocale('zh-CN'))

const APP = 'http://127.0.0.1:5173'
const prod: WebEnv = { appOrigin: 'katana://app', loopbackHttp: false }
const dev: WebEnv = { appOrigin: APP, loopbackHttp: true }
const say = (problem: Problem) => renderProblem(problem, i18n)

describe('checkWebUrl：只收 https，本机开发另收 http 回环', () => {
  it('https 收，给出规范化的网址与域名', () => {
    expect(checkWebUrl('  https://Quote.EastMoney.com/sh600519.html  ', prod)).toEqual({
      ok: true,
      url: 'https://quote.eastmoney.com/sh600519.html',
      host: 'quote.eastmoney.com',
    })
  })

  it('非 https 的协议拒，原因写出是哪个协议', () => {
    for (const text of ['javascript:alert(1)', 'data:text/html,<b>x</b>', 'file:///etc/passwd', 'ftp://a.example/']) {
      const result = checkWebUrl(text, prod)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(say(result.reason)).toMatch(/^只收 https 网址，不收 [a-z]+: 开头的$/)
    }
  })

  it('外网的 http 拒：明文传输', () => {
    const result = checkWebUrl('http://quote.eastmoney.com/sh600519.html', dev)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(say(result.reason)).toContain('只收 https')
  })

  it('http 回环只在开发环境收', () => {
    for (const host of ['localhost:4321', '127.0.0.1:8080', '[::1]:9000']) {
      expect(checkWebUrl(`http://${host}/page.html`, dev).ok).toBe(true)
      const result = checkWebUrl(`http://${host}/page.html`, prod)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(say(result.reason)).toBe('本机的 http 页面只在开发时能嵌，正式版只收 https')
    }
  })

  it('跟本应用同源的拒（同源页面在 sandbox 里不受隔离）；同机换个主机名不算同源', () => {
    const same = checkWebUrl(`${APP}/panel.html`, dev)
    expect(same.ok).toBe(false)
    if (!same.ok) expect(say(same.reason)).toContain('不能嵌本应用自己的页面')
    expect(checkWebUrl('http://localhost:5173/favicon.svg', dev).ok).toBe(true)
  })

  it('空、不完整、太长、带账号密码的拒', () => {
    const reason = (text: string) => {
      const result = checkWebUrl(text, prod)
      return result.ok ? null : say(result.reason)
    }
    expect(reason('   ')).toBe('还没填网址')
    expect(reason('quote.eastmoney.com/sh600519.html')).toBe('不是完整的网址：要以 https:// 开头')
    expect(reason(`https://a.example/${'x'.repeat(MAX_WEB_URL)}`)).toMatch(/^网址太长：\d+ 个字，最多 2048 个$/)
    expect(reason('https://user:secret@a.example/')).toContain('不能带用户名或密码')
  })
})

describe('fillWebUrl：联动品种的占位', () => {
  it('列出网址里的占位', () => {
    expect(placeholdersIn('https://a.example/{exchange}{code}?c={code}&x={EXCHANGE}')).toEqual([
      'exchange',
      'code',
      'EXCHANGE',
    ])
  })

  it('A 股三种写法：sh600519、SZ000001、430047.BJ', () => {
    expect(fillWebUrl('https://a.example/{exchange}{code}.html', '600519.XSHG')).toEqual({
      ok: true,
      url: 'https://a.example/sh600519.html',
    })
    expect(fillWebUrl('https://a.example/{EXCHANGE}{code}', '000001.XSHE')).toEqual({
      ok: true,
      url: 'https://a.example/SZ000001',
    })
    expect(fillWebUrl('https://a.example/q?s={code}.{EXCHANGE}', '430047.BJSE')).toEqual({
      ok: true,
      url: 'https://a.example/q?s=430047.BJ',
    })
  })

  it('不是 A 股：{code} 换成交易所原始代码，要交易所前缀的换不了', () => {
    expect(fillWebUrl('https://a.example/{code}', 'BTCUSDT-PERP.BINANCE')).toEqual({
      ok: true,
      url: 'https://a.example/BTCUSDT-PERP',
    })
    const result = fillWebUrl('https://a.example/{exchange}{code}', 'BTCUSDT.BINANCE')
    expect(result).toMatchObject({ ok: false, kind: 'symbol' })
    if (!result.ok) expect(say(result.reason)).toBe('联动品种 BTCUSDT 不是沪深北的 A 股，网址里的交易所前缀换不了')
  })

  it('换进去的值按网址编码', () => {
    expect(fillWebUrl('https://a.example/?q={code}', 'A&B C.XNAS')).toEqual({
      ok: true,
      url: 'https://a.example/?q=A%26B%20C',
    })
  })

  it('有占位、没选品种：no-symbol；没有占位的不看品种', () => {
    expect(fillWebUrl('https://a.example/{code}', null)).toMatchObject({ ok: false, kind: 'no-symbol' })
    expect(fillWebUrl('https://a.example/news', null)).toEqual({ ok: true, url: 'https://a.example/news' })
  })

  it('认不得的占位：写出是哪个、能用哪些', () => {
    const result = fillWebUrl('https://a.example/{ticker}', '600519.XSHG')
    expect(result).toMatchObject({ ok: false, kind: 'symbol' })
    if (!result.ok) expect(say(result.reason)).toBe('认不得的占位 {ticker}：能用的是 {code}、{exchange}、{EXCHANGE}')
  })

  it('预设只认的交易所：深市代码进沪市的页面拒', () => {
    const result = fillWebUrl('https://a.example/{code}', '000001.XSHE', ['XSHG'])
    expect(result).toMatchObject({ ok: false, kind: 'symbol' })
    if (!result.ok) expect(say(result.reason)).toBe('这个预设只认 SH 的代码，联动品种 000001 不是')
  })
})

describe('预设', () => {
  it('每个预设：https、带 {code}、按它认的交易所拼出来能过校验', () => {
    const sample: Record<string, string> = { XSHG: '600519.XSHG', XSHE: '000001.XSHE', BJSE: '430047.BJSE' }
    for (const preset of WEB_PRESETS) {
      expect(preset.url.startsWith('https://')).toBe(true)
      expect(placeholdersIn(preset.url)).toContain('code')
      for (const venue of preset.venues) {
        const filled = fillWebUrl(preset.url, sample[venue], preset.venues)
        expect(filled.ok).toBe(true)
        if (filled.ok) expect(checkWebUrl(filled.url, prod).ok).toBe(true)
      }
    }
  })

  it('巨潮的 orgId 按 gs + 交易所 + 0 + 代码拼', () => {
    const cninfo = WEB_PRESETS.find((preset) => preset.id === 'cninfo')!
    expect(fillWebUrl(cninfo.url, '000001.XSHE', cninfo.venues)).toEqual({
      ok: true,
      url: 'https://www.cninfo.com.cn/new/disclosure/stock?stockCode=000001&orgId=gssz0000001',
    })
  })
})

describe('输入值', () => {
  it('读写往返；选了预设不写网址，默认缩放不写', () => {
    expect(webParamsText({ preset: null, url: 'https://a.example/{code}', zoom: 100 })).toBe(
      '{"url":"https://a.example/{code}"}',
    )
    expect(webParamsText({ preset: 'cninfo', url: 'ignored', zoom: 125 })).toBe('{"preset":"cninfo","zoom":125}')
    expect(readWebParams('{"preset":"cninfo","zoom":125}')).toEqual({ preset: 'cninfo', url: '', zoom: 125 })
  })

  it('写坏的、认不得的预设、不在档上的缩放当没写', () => {
    expect(readWebParams('')).toEqual(EMPTY_WEB_PARAMS)
    expect(readWebParams('[1]')).toEqual(EMPTY_WEB_PARAMS)
    expect(readWebParams('{"preset":"nope","url":3,"zoom":133}')).toEqual(EMPTY_WEB_PARAMS)
  })

  it('缩放按档走，到头停住', () => {
    expect(stepZoom(DEFAULT_ZOOM, 1)).toBe(110)
    expect(stepZoom(DEFAULT_ZOOM, -1)).toBe(90)
    expect(stepZoom(200, 1)).toBe(200)
    expect(stepZoom(50, -1)).toBe(50)
  })

  it('自建嵌入页只存缩放值；读旧参数时丢掉网址（#3473）', () => {
    expect(embedZoomText(125)).toBe('{"zoom":125}')
    expect(embedZoomText(DEFAULT_ZOOM)).toBe('')
    expect(embedZoomText(133)).toBe('')
    expect(readEmbedZoom('{"url":"https://secret.example/?token=abc","zoom":125}')).toBe(125)
    expect(embedZoomText(readEmbedZoom('{"url":"https://secret.example/?token=abc","zoom":125}'))).toBe('{"zoom":125}')
    expect(embedZoomText(readEmbedZoom('{"url":"https://secret.example/?token=abc"}'))).toBe('')
  })
})

describe('webTarget：输入值加联动品种', () => {
  it('没填是 empty；填了能嵌是 ready', () => {
    expect(webTarget(EMPTY_WEB_PARAMS, null, prod)).toEqual({ state: 'empty' })
    expect(webTarget({ ...EMPTY_WEB_PARAMS, url: 'https://a.example/{code}' }, '600519.XSHG', prod)).toMatchObject({
      state: 'ready',
      url: 'https://a.example/600519',
      host: 'a.example',
      refuses: false,
    })
  })

  it('网址本身不对：没选品种也先说', () => {
    expect(webTarget({ ...EMPTY_WEB_PARAMS, url: 'http://evil.example/{code}' }, null, prod)).toMatchObject({
      state: 'invalid',
    })
  })

  it('认不得的占位：不看品种就报（设置里不让存）', () => {
    const result = checkTemplate({ ...EMPTY_WEB_PARAMS, url: 'https://a.example/{ticker}' }, prod)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(say(result.reason)).toBe('认不得的占位 {ticker}：能用的是 {code}、{exchange}、{EXCHANGE}')
    expect(checkTemplate({ ...EMPTY_WEB_PARAMS, preset: 'cninfo' }, prod)).toEqual({
      ok: true,
      host: 'www.cninfo.com.cn',
    })
  })

  it('网址对、没选品种：no-symbol', () => {
    expect(webTarget({ ...EMPTY_WEB_PARAMS, url: 'https://a.example/{code}' }, null, prod)).toMatchObject({
      state: 'no-symbol',
      template: 'https://a.example/{code}',
      host: 'a.example',
    })
  })

  it('拒嵌的预设标出来；预设不认的交易所是 symbol', () => {
    const sse = { ...EMPTY_WEB_PARAMS, preset: 'sse' }
    expect(webTarget(sse, '600519.XSHG', prod)).toMatchObject({ state: 'ready', refuses: true })
    expect(webTarget(sse, '000001.XSHE', prod)).toMatchObject({ state: 'symbol' })
  })

  it('联动品种换了，网址跟着换', () => {
    const params = { ...EMPTY_WEB_PARAMS, preset: 'eastmoney-quote' }
    expect(webTarget(params, '600519.XSHG', prod)).toMatchObject({
      url: 'https://quote.eastmoney.com/sh600519.html',
    })
    expect(webTarget(params, '000001.XSHE', prod)).toMatchObject({ url: 'https://quote.eastmoney.com/sz000001.html' })
  })
})

describe('过长的模板（#2753 Codex 意见）', () => {
  it('模板超过上限、换好占位后不超：存之前就拒，读回来不截断成错网址', () => {
    const url = `https://a.example/${'x'.repeat(MAX_WEB_URL - 30)}?s={exchange}&c={code}&e={EXCHANGE}`
    expect(url.length).toBeGreaterThan(MAX_WEB_URL)
    const params = readWebParams(webParamsText({ ...EMPTY_WEB_PARAMS, url }))
    expect(params.url).toBe(url)
    const checked = checkTemplate(params, { appOrigin: 'https://app.example', loopbackHttp: false })
    expect(checked.ok).toBe(false)
  })
})
