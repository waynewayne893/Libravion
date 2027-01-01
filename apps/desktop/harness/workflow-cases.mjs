// Closed synthetic inputs. No file name, program or path comes from a
// workflow message. The CLI and the local peers both use this manifest.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

export const sha256 = text => createHash('sha256').update(text).digest('hex')
export const pretty = value => JSON.stringify(value, null, 2) + '\n'
const baseline = `export function mean(values) {
  const rows = values.filter(Boolean)
  return rows.length ? rows.reduce((sum, x) => sum + x, 0) / rows.length : null
}
`
const change = `diff --git a/mean.mjs b/mean.mjs
--- a/mean.mjs
+++ b/mean.mjs
@@ -1,4 +1,4 @@
 export function mean(values) {
-  const rows = values.filter(Boolean)
+  const rows = values.filter(Number.isFinite)
   return rows.length ? rows.reduce((sum, x) => sum + x, 0) / rows.length : null
 }
`
const regression = `import assert from 'node:assert/strict'
import { mean } from './mean.mjs'

const tests = [
  [[0, 4, null], 2],
  [[0], 0],
  [[null, NaN, Infinity], null],
  [[-2, 0, 5], 1],
  [['3', false, 8], 8],
  [[], null],
]
for (const [input, expected] of tests) assert.equal(mean(input), expected)
console.log(JSON.stringify({ passed: tests.length }))
`
const months = `month,fund_bps,benchmark_bps
2025-01,100,60
2025-02,0,0
2025-03,-45,-20
2025-04,,7
2025-05,130,
2025-06,22,5
`
const analysis = `import { readFileSync } from 'node:fs'
const values = readFileSync(new URL('./sample.csv', import.meta.url), 'utf8').trimEnd().split('\\n').slice(1)
const differences = []
const missing = []
for (const row of values) {
  const [month, fund, benchmark] = row.split(',')
  if (fund === '' || benchmark === '') missing.push(month)
  else differences.push(Number(fund) - Number(benchmark))
}
const n = differences.length
const total = differences.reduce((sum, x) => sum + x, 0)
const result = { rows: values.length, pairs: n, missing, meanExcessBps: n ? total / n : null }
console.log(JSON.stringify(result))
`
const sources = `# 合成资料卡

- R1　通过初审的稿件必须进入复核。
- R2　进入复核的稿件至少进入自动复核或人工复核中的一项。
- R3　本批次所有稿件均未进入自动复核。

　　这些规则为本次逻辑练习拟定，不能用作实际出版流程的证据。
`
const argument = `# 通过初审是否必然进入人工复核

　　任取本批次中一篇通过初审的稿件。根据 R1，它进入复核。根据 R2，它进入自动复核或人工复核，二者也可以同时发生。R3 排除了自动复核，因此该稿件进入人工复核。

　　结论只涵盖同时满足三条规则的情形。删去 R3 时，一篇通过初审并进入复核的稿件可以只接受自动复核。它满足 R1 与 R2，却没有进入人工复核。以上推导也不保证存在通过初审的稿件。
`

export const cases = {
  software: {
    goal:'修复均值代码的零值遗漏并交付可复验补丁',
    scope:'只处理 mean.mjs 的合成样本，有限数参与平均，保留零值，空样本给出 null。',
    plan:'先验证包含零值的输入，再把按真值过滤改为只保留有限数，核对空集和负数。',
    acceptance:'补丁须可应用，六个边界用例通过，可以反向还原。',
    files:{ 'baseline.mjs':baseline, 'change.diff':change, 'regression.mjs':regression },
    claim:'修订仅改变均值函数的过滤谓词。零与负数保留，空样本返回 null。',
  },
  empirical: {
    goal:'用合成月度收益率做金融实证，复算平均超额收益',
    scope:'本地合成样本覆盖六个月，每月基金与基准收益均按基点记录，只用成对可观测月份。',
    plan:'按月核对完整性，以基金收益减基准收益。只对有效配对做等权平均，保留零收益。',
    acceptance:'逐月核对缺失月份、有效配对数和基点均值，禁止补零或外推。',
    files:{ 'sample.csv':months, 'analysis.mjs':analysis },
    claim:'仅使用完整月份，基金相对基准的等权平均超额收益见 result.json。样本为合成数据。',
  },
  research: {
    goal:'整理合成资料并对初审与人工复核的关系作逻辑推导',
    scope:'只使用三条合成规则。命题分别对应通过初审、进入复核、自动复核和人工复核。',
    plan:'把三条资料逐项写成前提，研究通过初审能否推出人工复核，再删去自动复核限制寻找反例。',
    acceptance:'逐条对应三项前提，验证全部布尔取值，并给出删去第三条前提的反例。',
    files:{ 'sources.md':sources, 'argument.md':argument },
    claim:'三条规则共同推出通过初审的稿件进入人工复核。缺少第三条时有反例。',
  },
}

export function chosen(id) {
  assert.ok(Object.hasOwn(cases, id), 'unknown synthetic case')
  return cases[id]
}

export function filesFor(id) {
  return [...Object.keys(chosen(id).files), ...(id === 'empirical' ? ['result.json'] : [])]
}
