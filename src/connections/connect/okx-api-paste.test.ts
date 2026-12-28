// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { parseOkxApiPaste } from './okx-api-paste'

// 都是假值，不是任何真实的 Key。
const KEY = 'aaaa1111-bbbb-cccc-dddd-ee0123456789'
const SECRET = 'FAKESECRET0123456789ABCDEF012345'

describe('parseOkxApiPaste', () => {
  it('中文样本：一行，字段之间是空格', () => {
    expect(
      parseOkxApiPaste(`apikey = "${KEY}" secretkey = "${SECRET}" IP = "" 备注名 = "我的模拟盘" 权限 = "读取/交易"`),
    ).toEqual({
      apiKey: KEY,
      apiSecret: SECRET,
      remark: '我的模拟盘',
      canWithdraw: false,
      canTrade: true,
    })
  })

  it('换行、制表符分隔，权限只读', () => {
    const text = `apikey = "${KEY}"\nsecretkey = "${SECRET}"\nIP = ""\n备注名 = "只读号"\t权限 = "读取"\n`
    expect(parseOkxApiPaste(text)).toEqual({
      apiKey: KEY,
      apiSecret: SECRET,
      remark: '只读号',
      canWithdraw: false,
      canTrade: false,
    })
    expect(parseOkxApiPaste(`apikey\t=\t"${KEY}"\tsecretkey\t=\t"${SECRET}"`)?.apiKey).toBe(KEY)
  })

  it('值不带引号、冒号、全角冒号与弯引号', () => {
    expect(parseOkxApiPaste(`apikey=${KEY} secretkey=${SECRET} 备注名=abc`)).toMatchObject({
      apiKey: KEY,
      apiSecret: SECRET,
      remark: 'abc',
    })
    expect(parseOkxApiPaste(`apikey：“${KEY}”\nsecretkey：“${SECRET}”`)).toMatchObject({
      apiKey: KEY,
      apiSecret: SECRET,
    })
  })

  it('备注名里有空格，不带引号也取到下一个字段名之前', () => {
    expect(parseOkxApiPaste(`apikey = ${KEY} secretkey = ${SECRET} 备注名 = my demo 1 权限 = 读取`)?.remark).toBe(
      'my demo 1',
    )
  })

  it('英文字段名（待核对的写法）：API key name、Permissions，含提现', () => {
    expect(
      parseOkxApiPaste(
        `API key = "${KEY}"\nSecret key = "${SECRET}"\nIP = ""\nAPI key name = "demo bot"\nPermissions = "Read/Withdraw"`,
      ),
    ).toEqual({ apiKey: KEY, apiSecret: SECRET, remark: 'demo bot', canWithdraw: true, canTrade: false })
    expect(parseOkxApiPaste(`APIKEY="${KEY}" SECRETKEY="${SECRET}" Permissions="Read only"`)).toMatchObject({
      canWithdraw: false,
      canTrade: false,
      remark: undefined,
    })
  })

  it('缺备注名、备注名为空、缺权限：照样解析；没有权限行不知道有没有交易权限（null），不下结论', () => {
    expect(parseOkxApiPaste(`apikey = "${KEY}" secretkey = "${SECRET}"`)).toEqual({
      apiKey: KEY,
      apiSecret: SECRET,
      remark: undefined,
      canWithdraw: false,
      canTrade: null,
    })
    expect(parseOkxApiPaste(`apikey = "${KEY}" secretkey = "${SECRET}" 备注名 = ""`)?.remark).toBeUndefined()
  })

  it('前后多余空白与换行', () => {
    expect(parseOkxApiPaste(`\n\n  apikey = "${KEY}"   \n  secretkey   =   "${SECRET}"  \n\n`)).toMatchObject({
      apiKey: KEY,
      apiSecret: SECRET,
    })
  })

  it('缺 Key 或缺 Secret、乱贴的文字、空串：返回 null', () => {
    expect(parseOkxApiPaste(`apikey = "${KEY}"`)).toBeNull()
    expect(parseOkxApiPaste(`secretkey = "${SECRET}"`)).toBeNull()
    expect(parseOkxApiPaste(`apikey = "" secretkey = "${SECRET}"`)).toBeNull()
    expect(parseOkxApiPaste('今天天气不错，随便贴点别的')).toBeNull()
    expect(parseOkxApiPaste(KEY)).toBeNull()
    expect(parseOkxApiPaste('')).toBeNull()
    expect(parseOkxApiPaste('   \n ')).toBeNull()
  })

  it('Key 里夹着空白（边界认错）：返回 null，不填半截', () => {
    expect(parseOkxApiPaste(`apikey = "${KEY} 多出来的字" secretkey = "${SECRET}"`)).toBeNull()
  })
})
