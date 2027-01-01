// Optional extension of the isolated native browser test. Planning and
// instantiation both use real workflow requests, never a provider call.
import assert from 'node:assert/strict'
import { cases } from './workflow-cases.mjs'

export async function planJobs({click,fill,visibleText,until,capture,evidence,js}) {
  const start = evidence.requests.length
  const goal = 'textarea[aria-label="想完成什么？"]'
  await click('切换工作台')
  await click('', '.wf-toggle')
  const plans = []
  for (const [id,example] of Object.entries(cases)) {
    await fill(goal,example.goal)
    await click('生成分工与复核计划')
    await visibleText('本地规则识别或采用')
    const name = await js('document.querySelector(\'input[aria-label="工作流名称"]\').value')
    assert.match(name,new RegExp('^'+({software:'软件研发',empirical:'金融实证',research:'学术研究'})[id]))
    const titles = () => js('[...document.querySelectorAll(\'nav[aria-label="节点与依赖"] button small\')].map(v=>v.innerText.split(" · ")[0])')
    let labels = await titles()
    assert.equal(labels.length,9)
    assert.equal(labels.filter(x => x === '待指派').length,4)
    await click('按当前会话建议分工')
    await until('button','填入 4 项建议')
    await visibleText('额度未知，需核对套餐')
    await capture('00-'+id+'-advice')
    await click('填入 4 项建议')
    labels = await titles()
    assert.equal(labels.filter(x => x === '待指派').length,0)
    for (const i of [1,3,5,7]) assert.ok(['Codex','Antigravity'].includes(labels[i]))
    assert.notEqual(labels[1],labels[5])
    assert.notEqual(labels[3],labels[5])
    await fill('textarea[aria-label="验收标准"]','本地核对，待补充独立证据。')
    await click('取消编辑')
    await click('放弃修改')
    await until(goal)
    plans.push({id,nodes:labels.length,reviewSeparate:true})
  }
  const reads = evidence.requests.slice(start)
  for (const op of ['proposeProductivity','advise']) assert.equal(reads.filter(r => r.op === op && !r.failed).length,3)
  assert.ok(reads.every(r => ['list','projectBudget','advise','proposeProductivity'].includes(r.op)))
  evidence.plans = plans
  await click('回到空间')
}

async function centerField(js,selector) {
  const visible = await js(`(async () => {
    const field=document.querySelector(${JSON.stringify(selector)})
    if (!field) return false
    field.scrollIntoView({behavior:'instant',block:'center',inline:'nearest'})
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
    const {left,right,top,bottom}=field.getBoundingClientRect()
    return left>=0 && right<=innerWidth && top>=0 && bottom<=innerHeight &&
      document.elementFromPoint((left+right)/2,(top+bottom)/2)===field
  })()`)
  assert.ok(visible,selector+' must be visible and unobstructed')
}

export async function useLibrary({click,fill,visibleText,until,capture,evidence,js}) {
  const count = evidence.requests.filter(r => r.op === 'submit').length
  await click('星座方法库')
  const scope = '.workflow-panel details:not([open]) > summary'
  await visibleText('通用协作 · 第 1 版')
  const text = await js('Array.from(document.querySelectorAll(' + JSON.stringify(scope) +
    ')).find(e=>e.textContent.includes("通用协作 · 第 1 版"))?.textContent')
  assert.ok(text)
  await click(text.trim(),scope)
  await fill('textarea[aria-label="新任务目标"]','复算另一份本地合成样本')
  await fill('textarea[aria-label="本次最终验收要求"]','核对新样本的独立复算记录。')
  await fill('select[aria-label="指定输入节点"]','0')
  await fill('textarea[aria-label="仅此节点的输入"]','只核对新的样本。')
  const taskSelect = 'select[aria-label="指定输入节点"]'
  const steps = await js('Array.from(document.querySelector(' + JSON.stringify(taskSelect) + ').options,x=>x.value)')
  const other = steps.find(i => i !== '' && i !== '0')
  assert.ok(other)
  await fill(taskSelect,other)
  await fill('textarea[aria-label="仅此节点的验收要求"]','单独交付复算依据。')
  await fill(taskSelect,'0')
  assert.equal(await js('document.querySelector(\'textarea[aria-label="仅此节点的输入"]\').value'),'只核对新的样本。')
  await centerField(js,'textarea[aria-label="仅此节点的验收要求"]')
  await capture('05b-parameters')
  await click('用这版星座新建草稿')
  await visibleText('零轮次可保存草稿')
  assert.equal(await js('document.querySelector(".workflow-panel input[type=number]").value'),'0')
  const fields = await js('Array.from(document.querySelectorAll(".workflow-panel input,.workflow-panel textarea")).map(e=>e.value)')
  assert.ok(fields.includes('只核对新的样本。'))
  assert.doesNotMatch(fields.join(' '),/未获准转交|17\+24|17 与 24|反算 41/)
  const nav = 'nav[aria-label="节点与依赖"] button'
  const title = await js('document.querySelectorAll(' + JSON.stringify(nav) + ')[' + Number(other) + '].textContent.trim()')
  await click(title,nav)
  assert.equal(await js('document.querySelector(\'textarea[aria-label="验收标准"]\').value'),'单独交付复算依据。')
  await centerField(js,'textarea[aria-label="验收标准"]')
  await capture('06-new-method')
  await click('保存草稿')
  await visibleText('Agent 已用 0 / 0 轮')
  const saved = evidence.requests.filter(r => r.op === 'save').at(-1)
  assert.ok(!saved.failed && saved.state === 'draft')
  assert.equal(evidence.requests.filter(r => r.op === 'submit').length,count)
  evidence.method = {edition:1,state:saved.state,parameterizedSteps:2,reusedWithoutSubmission:true}
  await click('返回列表')
  await until('button','管理已共享方法')
}
