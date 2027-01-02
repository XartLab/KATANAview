// SPDX-License-Identifier: AGPL-3.0-only
import type { PineDiagnostic } from '@katanaview/pine-wasm'
import { t } from '@lingui/core/macro'
import { pineDiagnosticMessage } from './limits'

const quoted = (message: string, pattern: RegExp): string | null => message.match(pattern)?.[1] ?? null

function expectedTokenHint(message: string): string {
  const token = quoted(message, /Expected '([^']+)'/)
  if (!token) return t`语法不完整，请检查附近是否缺少括号、逗号或符号`
  if (token === '(' || token === ')') return t`缺少「${token}」，请检查括号是否配对`
  if (token === ']') return t`缺少「]」，请补齐中括号`
  if (token === '=') return t`缺少「=」，请补全赋值符号`
  if (token === '=>') return t`缺少「=>」，请检查函数定义或 switch 分支写法`
  if (token === '>') return t`缺少「>」，请检查泛型参数是否闭合`
  return t`此处缺少「${token}」，请补齐该符号`
}

/** 将 Pine 引擎的英文诊断转成中文原因与修改建议；未收录的条目保留原文。 */
export function explainPineDiagnostic(item: Pick<PineDiagnostic, 'code' | 'message'>): string {
  const { code, message } = item
  switch (code) {
    case 'PINE0001':
      return t`缺少版本声明，请在首行添加 //@version=6`
    case 'PINE0002': {
      const version = quoted(message, /Pine Script version (\S+)/)
      if (version) return t`暂不支持 Pine v${version}，当前只支持 Pine v6 语法`
      return t`暂不支持该脚本版本，当前只支持 Pine v6 语法`
    }
    case 'PINE1001': {
      const ch = quoted(message, /Unexpected character '([^']+)'/)
      if (ch) return t`包含无法识别的字符「${ch}」，请删除或改为半角英文符号`
      return t`包含无法识别的字符，请删除或改为半角英文符号`
    }
    case 'PINE1002':
      return t`缩进必须是 4 个空格的整数倍，请把该行缩进调整为 4 个空格的倍数`
    case 'PINE1003':
      return t`字符串缺少闭合引号，请在行尾补齐配对的引号`
    case 'PINE1004':
      return t`十六进制颜色须为 6 位或 8 位（例如 #ff6600），请检查颜色写法`
    case 'PINE1005':
      return t`数字格式不正确，请检查小数点或数字写法`
    case 'PINE2001':
      return t`此处缺少完整语句，请补全表达式或删除多余符号`
    case 'PINE2002': {
      const owner = quoted(message, /Expected an indented block after ([^.]+)\./)
      if (owner) return t`${owner} 后缺少缩进代码块，请在下一行缩进 4 个空格写执行语句`
      return t`此处缺少缩进代码块，请在下一行缩进 4 个空格写执行语句`
    }
    case 'PINE2003':
      return t`此处缺少表达式，请补全变量、数值或函数调用`
    case 'PINE2004':
      return t`点号「.」后缺少成员名，请补全属性或方法名（如 ta.ema）`
    case 'PINE2006':
      return t`只能调用具名函数，请检查括号前是否为有效的函数名`
    case 'PINE2007':
      return t`三元表达式格式有误，请按「条件 ? 真值 : 假值」补全问号和冒号`
    case 'PINE2008':
      return expectedTokenHint(message)
    case 'PINE2009':
      return t`for 循环缺少循环变量名，请按「for i = 0 to 10」格式书写`
    case 'PINE2010':
      if (message.includes("'to'")) return t`for 循环缺少「to」，请按「for i = 0 to 10」格式书写`
      return t`for 循环缺少「=」或「in」，请检查循环头部写法`
    case 'PINE2011':
      return t`函数定义缺少参数名，请检查参数列表`
    case 'PINE2012':
      return t`此处缺少类型名（如 int、float、bool、string），请补全类型`
    case 'PINE2013':
      return t`行尾存在多余内容，请检查是否缺少换行、逗号或运算符`
    case 'PINE2014':
      return t`整数超出范围，请缩小数值或改用小数`
    case 'PINE2015':
      return t`缺少成员或字段名，请检查定义格式`
    case 'PINE2016':
      return t`只能给变量或对象字段赋值，请检查等号左侧写法`
    case 'PINE2017':
      return t`枚举标题必须是常量字符串，请用引号包裹`
    case 'PINE3001':
      return t`脚本须包含且仅包含一个 indicator()、strategy() 或 library() 声明，请检查脚本头部`
    case 'PINE3002': {
      const decl = quoted(message, /^(\w+)\(\) title/)
      if (decl) return t`${decl}() 的标题必须是常量字符串，请用双引号包裹`
      return t`脚本标题必须是常量字符串，请用双引号包裹`
    }
    case 'PINE3010': {
      const fn = quoted(message, /^([\w.]+) requires/)
      if (fn) return t`${fn}() 的默认值必须是常量，请直接填写数字、字符串或布尔值`
      return t`输入参数的默认值必须是常量，请直接填写常量值`
    }
    case 'PINE3020': {
      const name = quoted(message, /Variable '([^']+)'/)
      if (name) return t`变量「${name}」已声明，修改已有变量请改用 := 而不是 =`
      return t`变量已声明，修改已有变量请改用 := 而不是 =`
    }
    case 'PINE3021':
      return t`Pine v6 中布尔值不能为 na，请改用 false 或 true`
    case 'PINE3022': {
      const name = quoted(message, /undeclared variable '([^']+)'/)
      if (name) return t`变量「${name}」尚未声明，首次赋值请用 = 而不是 :=`
      return t`变量尚未声明，首次赋值请用 = 而不是 :=`
    }
    case 'PINE3023':
      return t`break 和 continue 只能在循环体内使用，请移入 for 或 while 缩进块内`
    case 'PINE3030':
    case 'PINE3031':
    case 'PINE3032': {
      const name = quoted(message, /variable '([^']+)'/)
      if (name) return t`变量「${name}」赋值类型不匹配，请检查右侧表达式类型或调整类型标注`
      const call = message.match(/Cannot call '([^']+)' with '([^']+)'/)
      if (call) return t`调用 ${call[1]}() 时参数「${call[2]}」类型不匹配，请改传固定整数或 input.int()`
      return t`类型不匹配，请检查赋值或函数参数的类型`
    }
    case 'PINE3033':
      return t`条件表达式必须是布尔值，请改用比较运算（如 close > open）`
    case 'PINE3034': {
      const op = quoted(message, /Operator '([^']+)'/)
      if (op) return t`运算符「${op}」两侧类型不匹配，请检查参与运算的变量类型`
      return t`运算符两侧类型不匹配，请检查参与运算的变量类型`
    }
    case 'PINE3048': {
      const stmt = quoted(message, /^"([^"]+)" is not a valid statement/)
      if (stmt) return t`「${stmt}」不是合法语句，请检查拼写或改为赋值、函数调用`
      return t`不是合法语句，请检查拼写或改为赋值、函数调用`
    }
    case 'PINE3050':
    case 'PINE4008': {
      const name = quoted(message, /Undefined variable '([^']+)'/)
      if (name) return t`未定义变量「${name}」，请先用 = 定义或检查拼写`
      return t`未定义变量，请先用 = 定义或检查拼写`
    }
    case 'PINE3051': {
      const name = quoted(message, /Undefined function '([^']+)'/)
      if (name) return t`未定义函数「${name}」，请检查函数名拼写或命名空间前缀（如 ta.ema）`
      return t`未定义函数，请检查函数名拼写或命名空间前缀`
    }
    case 'PINE3053': {
      const name = quoted(message, /^'([^']+)' is not a function/)
      const hint = quoted(message, /Did you mean '([^']+)'\?/)
      if (name && hint) return t`不支持函数「${name}」，你是想写「${hint}」吗？`
      if (name) return t`不支持函数「${name}」，请检查函数名拼写或改用支持的内置函数`
      return t`不支持该函数，请检查函数名拼写或改用支持的内置函数`
    }
    case 'PINE3063':
      return t`存在不支持的递归调用，请改用循环或历史引用`
    case 'PINE3066':
    case 'PINE3067': {
      const sig = quoted(message, /Wrong number of arguments for '([^']+)'/)
      if (sig) return t`参数数量不对，请按 ${sig} 检查传入参数`
      const fn = quoted(message, /No overload of '([^']+)'/)
      if (fn) return t`调用 ${fn}() 的参数数量或类型不匹配，请检查参数顺序和类型`
      return t`函数参数数量或类型不匹配，请检查调用参数`
    }
    case 'PINE3077': {
      const match = message.match(/The '([^']+)' function does not have an argument with the name '([^']+)'/)
      if (match) {
        const [, fn, param] = match
        return t`${fn}() 不认识参数「${param}」，请删除或核对 Pine v6 参数名`
      }
      return t`函数收到不认识的具名参数，请删除或核对 Pine v6 参数名`
    }
    case 'PINE4006':
      return t`历史引用偏移量不能为负数，请确保中括号内的索引大于等于 0`
    case 'PINE4007': {
      const name = quoted(message, /function '([^']+)'/) ?? quoted(message, /method '([^']+)'/)
      if (name) return t`未知或暂不支持的函数「${name}」，请检查拼写或换用支持的内置函数`
      return t`未知或暂不支持的函数，请检查拼写或换用支持的内置函数`
    }
    case 'PINE4015': {
      const name = quoted(message, /^([\w.]+) is only available/)
      if (name) return t`${name} 只能在策略脚本中使用，请把脚本声明从 indicator() 改为 strategy()`
      return t`该接口只能在策略脚本中使用，请把脚本声明改为 strategy()`
    }
    case 'PINE8004':
      return t`单根 K 线指令数超限，请简化循环或减少重复计算`
    case 'PINE8005':
      return t`函数调用层级过深，请减少嵌套或改用循环`
    case 'PINE8007':
      return t`脚本运行超时，请减少循环次数或缩小计算范围`
    case 'PINE9001': {
      const match = message.match(/Unsupported (\w+)\(\) argument '([^']+)'/)
      if (match) return t`${match[1]}() 不支持参数「${match[2]}」，请删除或改用支持的参数`
      return t`声明包含不支持的参数，请删除或改用支持的参数`
    }
    case 'PINE9003': {
      const name = quoted(message, /Feature '([^']+)'/)
      if (name) return t`当前版本暂不支持特性「${name}」，请改用其他写法`
      return t`当前版本暂不支持该特性，请改用其他写法`
    }
    case 'PINE9005':
      return t`暂不支持追踪止损，请改用固定止损价 stop=...`
    default:
      // 超上限那几条归 limits.ts
      return pineDiagnosticMessage(item)
  }
}

function lineFromOffset(source: string, offset: number): number {
  const clamped = Math.max(0, Math.min(offset, source.length))
  return source.slice(0, clamped).split('\n').length
}

/** 一条诊断写成一行：第几行、中文原因与修改建议。 */
export function formatPineDiagnostic(item: PineDiagnostic, source?: string): string {
  const { line, offset } = item.range.start
  const at = source === undefined ? Math.max(1, line) : lineFromOffset(source, offset)
  return t`第 ${at} 行：${explainPineDiagnostic(item)}`
}

/** Worker 级或通用英文错误转中文；空值返回 null。 */
export function localizePineError(error: string | undefined): string | null {
  if (!error) return null
  if (error.startsWith('timeout:')) return t`脚本运行超时，请减少循环次数或缩小计算范围`
  if (error === 'pine worker failed') return t`脚本引擎异常中断，请稍后重试`
  return error
}
