// Exercise the same NodeDetail controls as a person would use, with the
// last observed flow, the selected text and the exported file bytes. Never
// pass an expected request or response into the component as a default.
import assert from 'node:assert/strict'
import { React, TestRenderer, act, textOf } from '../test/componentHarness.mjs'

export function nodeForms(NodeDetail, artifacts) {
  let renderer
  const actions = []
  const field = label => renderer.root.findByProps({'aria-label':label})
  async function fill(label, value) {
    const control = typeof label === 'string' ? field(label) : label
    assert.ok(!control.props.disabled && !control.props.readOnly)
    await act(async () => control.props.onChange({target:{value,checked:value}}))
  }
  async function pick(label, name) {
    const control = typeof label === 'string' ? field(label) : label
    const names = Array.isArray(name) ? name : [name]
    const files = names.map(n => {
      assert.ok(Object.hasOwn(artifacts,n))
      return new File([artifacts[n]],n)
    })
    const picker = {files,value:'private'}
    assert.ok(!control.props.disabled)
    if (files.length > 1) assert.ok(control.props.multiple)
    await act(async () => control.props.onChange({currentTarget:picker}))
    assert.equal(picker.value,'')
  }
  async function recheck(flow) {
    const records = flow.nodes.find(n=>n.id==='verify').localFiles
    const shared = flow.nodes.find(n=>n.id==='share').handoff.material.files
    const summary = () => textOf(field('审批文件核对'))
    const total = shared.length + records.length
    assert.ok(summary().includes('未核对 ' + total))
    // Select each group through its own file picker. Use the workspace
    // bytes in reverse order, never a copy of the excerpt on the screen.
    for (const [title,files] of [['本地交付文件',records],['交接材料',shared]]) {
      const groups = renderer.root.findAllByType('details').filter(g =>
        g.findAllByType('summary').some(s => textOf(s).startsWith(title)))
      assert.equal(groups.length,1,title)
      await pick(groups[0].findByProps({type:'file'}),files.map(f=>f.name).reverse())
    }
    assert.ok(summary().includes('一致 ' + total + ' · 未核对 0 · 核对中 0 · 异常 0'))
  }
  async function click(label) {
    const buttons = renderer.root.findAllByType('button').filter(b => textOf(b) === label)
    assert.equal(buttons.length,1,label)
    assert.ok(!buttons[0].props.disabled,'disabled: ' + label)
    await act(async () => buttons[0].props.onClick())
  }
  async function handoff({excerpt, evidence, material}) {
    await fill('交接摘录',excerpt)
    if (evidence.length) await fill('交付证据（可选）',evidence.join('\n'))
    if (material) {
      await fill('附加交接材料',true)
      await fill('交接验收要求',material.acceptance)
      if (material.diff) await fill('Diff 原文（可选）',material.diff)
      for (const file of material.files) {
        await pick('本机查看文件',file.name)
        await fill('文件摘录（可选，须为原文）',file.excerpt)
        await click('加入文件引用与摘录')
      }
    }
    await click('确认交接摘录')
  }
  async function complete({text,citations,localFiles}) {
    await fill('交付结果',text)
    for (const c of citations ?? []) {
      await fill('引用 ' + c.sourceId + ' 的原文',true)
      await fill('引文 · ' + c.sourceId,c.excerpt)
    }
    if (localFiles) {
      await fill('登记本地交付文件',true)
      for (const f of localFiles) await pick('选择本地交付文件',f.name)
    }
    await click('提交交付结果')
  }
  async function request(flow, {project,cmd}) {
    assert.equal(flow.projectId,project)
    assert.deepEqual({id:flow.id,revision:flow.revision},cmd.flow)
    const sent = []
    const element = React.createElement(NodeDetail,{
      flow, node:flow.definition.nodes.find(n => n.id === cmd.nodeId),
      run:flow.nodes.find(n => n.id === cmd.nodeId),disabled:false,pending:false,sessions:[],
      change:request => { sent.push(request) },
    })
    await act(async () => {
      if (renderer) renderer.update(element)
      else renderer = TestRenderer.create(element)
    })
    const action = cmd.action ?? cmd.op
    switch (action) {
      case 'complete': await complete(cmd); break
      case 'accept': await click('验收通过并解锁后续任务'); break
      case 'handoff': await handoff(cmd); break
      case 'reconcile': await click('核对请求结果'); break
      case 'correct':
        await fill('人工补充内容',cmd.text)
        await click('保存人工补充')
        break
      case 'assign': {
        const option = renderer.root.findAllByType('option').filter(o => o.props.value === cmd.agent)
        assert.equal(option.length,1)
        assert.ok(!option[0].props.disabled)
        await fill(option[0].parent,cmd.agent)
        await click('确认改派')
        break
      }
      case 'retry': await click('重试失败节点'); break
      case 'approve':
        await recheck(flow)
        await fill('审批意见（拒绝时必填）',cmd.text)
        await click('批准')
        break
      case 'publish':
        await fill('项目成果摘录',cmd.excerpt)
        await click('确认存入项目资料')
        break
      default: assert.fail('unexpected node operation ' + action)
    }
    assert.deepEqual(sent,[cmd])
    actions.push(action)
    return sent[0]
  }
  return {
    request,
    verify:() => assert.deepEqual(actions,['complete','accept','handoff','reconcile','correct','assign','retry',
      'accept','handoff','accept','complete','accept','approve','publish']),
    close:async () => { if (renderer) await act(async () => renderer.unmount()) },
  }
}
