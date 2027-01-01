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
    const beforeCheck = evidence.requests.length
    await click('核对已有分工')
    await visibleText('仅核对当前可用条件')
    const rows = await js(`[...document.querySelectorAll('.workflow-panel small')]
      .filter(e => e.innerText.startsWith('已有指派 · ')).map(e => e.innerText)`)
    assert.equal(rows.length,4)
    for (const [i,j] of [1,3,5,7].entries()) {
      assert.ok(rows[i].includes(labels[j]+' / ') && rows[i].includes('额度未知'))
    }
    assert.deepEqual(await titles(),labels)
    assert.deepEqual(evidence.requests.slice(beforeCheck).map(r=>r.op),['advise'])
    await fill('textarea[aria-label="验收标准"]','本地核对，待补充独立证据。')
    assert.ok(await js("!document.body.innerText.includes('已有指派 · ')"))
    await click('取消编辑')
    await click('放弃修改')
    await until(goal)
    plans.push({id,nodes:labels.length,reviewSeparate:true,checkedAssignments:rows.length})
  }
  const split = 'input[aria-label="按清单逐项交付"]'
  const parallel = 'input[aria-label="确认清单各项互不依赖"]'
  const criteria = '逐项标明假设和可复验的依据。'
  const first = '列明甲的时间范围。', second = '说明乙的反例。'
  await fill(goal,['学术研究，分别并行','1. 整理材料甲的前提','本项验收：'+first,
    '2. 核对材料乙的假设','本项验收：'+second,'验收标准：'+criteria].join('\n'))
  await click('',split)
  await click('生成分工与复核计划')
  await visibleText('逐项拆为 2 项')
  await visibleText('5 轮请求')
  const layers = async count => assert.ok(await js('document.querySelector(\'section[aria-label="权限与预算"]\').textContent.includes("按依赖排列有 ' + count + ' 层")'))
  await layers(11)
  await click('',parallel)
  await layers(9)
  await capture('00-itemized-review')
  await click('',parallel)
  await layers(11)
  await click('',parallel)
  await click('按当前会话建议分工')
  await click('填入 5 项建议')
  // The picker groups nodes by depth. Its stable display numbers, not DOM
  // order, identify the two authors, their human selections and the review.
  const assigned = await js(`Object.fromEntries([...document.querySelectorAll('nav[aria-label="节点与依赖"] button')].map(b =>
    [parseInt(b.querySelector('strong').innerText,10), b.querySelector('small').innerText.split(' · 依赖 ')]))`)
  assert.equal(Object.keys(assigned).length,11)
  for (const i of [2,4,6,8,10]) assert.ok(['Codex','Antigravity'].includes(assigned[i][0]))
  for (const i of [2,4,6]) assert.notEqual(assigned[i][0],assigned[8][0])
  assert.deepEqual([4,6,5,7,8,9,10,11].map(i => assigned[i][1]),['3','3','4','6','5、7','4、6、8','9','4、6、8、9、10'])
  for (const index of [4,5,6,7,8,9,10,11]) {
    const label = await js(`[...document.querySelectorAll('nav[aria-label="节点与依赖"] button strong')]
      .find(el => parseInt(el.innerText,10) === ${index}).innerText`)
    await click(label,'nav[aria-label="节点与依赖"] button strong')
    const acceptance = await js(`document.querySelector('textarea[aria-label="验收标准"]').value`)
    assert.equal(acceptance.includes(criteria),index!==5 && index!==7,'common criterion on node ' + index)
    assert.equal(acceptance.includes('第 1 项验收　'+first),index<=5 || index>=8,'first criterion on node ' + index)
    assert.equal(acceptance.includes('第 2 项验收　'+second),index>=6,'second criterion on node ' + index)
  }
  await capture('00-itemized-final')
  await click('取消编辑')
  await click('放弃修改')
  await until(goal)
  await click('',split)
  evidence.itemized = { nodes:11, turns:5, serialLayers:11, parallelLayers:9, criteriaVerified:6, itemCriteriaVerified:8, reviewSeparate:true }
  const reads = evidence.requests.slice(start)
  assert.equal(reads.filter(r => r.op === 'proposeProductivity' && !r.failed).length,4)
  assert.equal(reads.filter(r => r.op === 'advise' && !r.failed).length,7)
  assert.ok(reads.every(r => ['list','projectBudget','advise','proposeProductivity'].includes(r.op)))
  evidence.plans = plans
  // Call the B entry through the same isolated Vite / Rust bridge, without
  // claiming a C control is connected or persisting an imported layout.
  const beforeLayout = evidence.requests.length
  const reviewed = await js(`(async () => {
    const host = await import('/src/workflow/host.ts')
    const planet = (key, role) => ({key,role,name:'核对 '+key,goal:'本步目标 '+key,acceptance:'验收 '+key,
      agent:'codex',model:'DO_NOT_IMPORT',fallback:'antigravity'})
    const layout = {goal:'OLD_GOAL',planets:[planet('design','planner'),planet('work','executor'),planet('audit','auditor')],
      routes:[{key:'a',sourceKey:'design',targetKey:'work',kind:'gate'},
        {key:'b',sourceKey:'work',targetKey:'audit',kind:'handoff'}]}
    return await host.proposeLayout(1,layout,{goal:'本次孤立任务',issues:[]})
  })()`)
  const draft = reviewed.definition
  assert.equal(draft.policy.maxAgentTurns,0)
  assert.equal(draft.goal,'本次孤立任务')
  assert.deepEqual(draft.nodes.map(n=>[n.kind,n.dependsOn]),[
    ['agent',[]],['agent',['step4']],['agent',['step5']],['approval',['step1']],
    ['human',['step2']],['approval',['step1','step2','step3']],
  ])
  assert.equal(draft.nodes[2].acceptance,'验收 audit')
  assert.ok(draft.nodes.every(n=>!n.agent && !n.fallback && !n.energy && !n.context && !n.links.length))
  assert.doesNotMatch(JSON.stringify(draft),/OLD_GOAL|DO_NOT_IMPORT/)
  assert.deepEqual(evidence.requests.slice(beforeLayout).map(r=>r.op),['proposeTemplate','advise'])
  evidence.layout = {nodes:draft.nodes.length,turns:draft.policy.maxAgentTurns,humanSteps:3}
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
  await visibleText('起始星座 · 第 1 版 · 通用协作')
  await visibleText('当前协作结构与起始版本一致')
  evidence.method = {edition:1,state:saved.state,structure:'matching',parameterizedSteps:2,reusedWithoutSubmission:true}
  await click('返回列表')
  await until('button','管理已共享方法')
  await takeOverJob({click,fill,visibleText,until,capture,evidence,js})
}

// Synthetic bytes only. Exercise the actual file input and change handler
// without accessing a user directory or invoking a native system picker.
async function chooseSynthetic({until,js},label,value) {
  const field = '.workflow-panel [aria-label="节点详情"] input[aria-label="'+label+'"]'
  await until(field)
  const cleared = await js(`(() => {
    const picker = document.querySelector(${JSON.stringify(field)})
    const transfer = new DataTransfer()
    transfer.items.add(new File([${JSON.stringify(value)}],"复验记录.csv"))
    picker.files = transfer.files
    picker.dispatchEvent(new Event("change",{bubbles:true}))
    return !picker.value && picker.files.length === 0
  })()`)
  assert.equal(cleared,true)
}

// The original workflow has exhausted the project budget. A new unsent
// executor can still be replaced by Human without a preview or submission.
async function takeOverJob({click,fill,visibleText,until,capture,evidence,js}) {
  const start = evidence.requests.length
  const group = '.workflow-panel .wf-templates'
  await click('', '.workflow-panel details:has(.wf-templates) > summary')
  await click('通用交付 · 2 个节点',group+' button strong')
  await fill('input[aria-label="工作流名称"]','本地人工接续')
  await fill('.workflow-panel select:has(option[value="agent"])','agent')
  await fill('.workflow-panel select:has(option[value="codex"])','codex')
  await fill('.workflow-panel input[type=number]','1')
  await click('保存草稿')
  await click('启动工作流')
  await visibleText('项目累计轮次已达上限')
  await click('改由本人完成')
  await click('保留 Agent 任务')
  assert.ok(!evidence.requests.slice(start).some(r=>r.op==='takeOver'))
  await click('改由本人完成')
  await click('确认接续并暂停')
  await visibleText('本人接续 · 原任务尚未发送')
  await click('刷新状态')
  await click('继续运行')
  await fill('textarea[aria-label="交付结果"]','已逐项核对合成输入，执行者为本人。')
  const original = 'selected,value\nSYNTHETIC_PRIVATE_ROW,41'
  await click('','input[aria-label="登记本地交付文件"]')
  await chooseSynthetic({until,js},'选择本地交付文件',original)
  await visibleText('移除 复验记录.csv')
  assert.ok(await js('!document.body.textContent.includes("SYNTHETIC_PRIVATE_ROW")'))
  await click('提交交付结果')
  await visibleText('已完成 1 / 2 个节点')
  await click('2. 验收交付物','nav[aria-label="节点与依赖"] button strong')
  await visibleText('已逐项核对合成输入，执行者为本人。')
  await click('本地交付文件 · 1 份','.workflow-panel [aria-label="节点详情"] summary')
  const field = '复核 复验记录.csv'
  await chooseSynthetic({until,js},field,original.replace('41','40'))
  await visibleText('不一致，请检查原始文件')
  await visibleText('文件核对异常')
  await visibleText('一致 0 · 未核对 0 · 核对中 0 · 异常 1')
  await chooseSynthetic({until,js},field,original)
  await visibleText('本次文件名、大小和 SHA-256 一致')
  await visibleText('一致 1 · 未核对 0 · 核对中 0 · 异常 0')
  assert.ok(await js('!document.body.textContent.includes("文件核对异常")'))
  assert.ok(await js('!document.body.textContent.includes("SYNTHETIC_PRIVATE_ROW")'))
  await centerField(js,'.workflow-panel [aria-label="节点详情"] input[aria-label="复核 复验记录.csv"]')
  await capture('07-local-verification')
  await fill('textarea[aria-label^="审批意见"]','本地生成的记录与人工交付相符。')
  await click('批准','.workflow-panel button')
  await visibleText('已完成 2 / 2 个节点')
  await visibleText('Agent 已用 0 / 1 轮')
  const calls = evidence.requests.slice(start)
  const changes = calls.filter(r=>['save','control','node','takeOver'].includes(r.op))
  assert.deepEqual(changes.map(r=>[r.op,r.state]),[
    ['save','draft'],['control','active'],['takeOver','paused'],['control','active'],['node','active'],['node','done']])
  assert.ok(changes.every((r,i)=>!r.failed && r.id===changes[0].id && r.revision===i+1))
  assert.ok(!calls.some(r=>r.op==='preview'||r.op==='submit'||r.op==='setBudget'))
  evidence.takeOver = {states:changes.map(r=>r.state),agentTurns:0,approved:true,
    localFiles:{different:true,matched:true,contentDisplayed:false}}
  await centerField(js,'.workflow-panel nav[aria-label="节点与依赖"]')
  await capture('07-manual-delivery')
  await click('返回列表')
  await until('button','管理已共享方法')
}
