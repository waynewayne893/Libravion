import { useRef, useState } from 'react'
import type { Flow, MethodPage, MethodPreview, OwnedMethod, Topic } from './contract'
import { methodPreview, ownedMethods, problem, shareMethod, withdrawMethod } from './host'
import { reference } from './model'

export function ShareMethod({ flow, disabled }: { flow:Flow; disabled:boolean }) {
  const [preview,show]=useState<MethodPreview>()
  const [selected,choose]=useState<Topic[]>([])
  const [notice,report]=useState('')
  const [busy,wait]=useState(false)
  const lock=useRef(false)
  if (flow.state !== 'done' || !flow.definition.nodes.some(n=>n.kind === 'approval') ||
      !flow.definition.nodes.some(n=>n.kind === 'agent')) return null
  async function handle(confirm:boolean) {
    if (lock.current || disabled || (confirm && (!preview || !selected.length))) return
    lock.current=true
    wait(true)
    report('')
    try {
      if (confirm && preview) {
        const topics=preview.items.filter(v=>selected.includes(v.id)).map(v=>v.id)
        await shareMethod(flow.projectId,preview,topics)
        show(undefined)
        report('已向本机其他项目共享所选步骤。可在工作流列表的「管理已共享方法」撤回。')
      } else show(await methodPreview(flow.projectId,reference(flow)))
    } catch (e) {
      show(undefined)
      report(problem(e,'请核对最终审批与来源，或在工作流列表中查看共享状态。'))
    } finally {
      choose([])
      wait(false)
      lock.current=false
    }
  }
  return <div className="wf-stack">
    {!preview && <button tabIndex={0} type="button" disabled={busy || disabled} onClick={()=>void handle(false)}>选择可复用方法</button>}
    {notice && <p role="status" className="wf-note">{notice}</p>}
    {preview && <fieldset className="wf-stack wf-note" disabled={disabled || busy}>
      <legend>仅向本机其他项目共享所选步骤</legend>
      <small>由流程结构生成通用核对清单。勾选下方完整文字后确认。项目名称、会话、原始目标、成果与厂商不会进入清单。</small>
      {preview.items.map(item=><label className="wf-check" key={item.id}>
        <input type="checkbox" checked={selected.includes(item.id)}
          onChange={e=>choose(e.target.checked ? [...selected,item.id] : selected.filter(s=>s!==item.id))} />
        {item.text}
      </label>)}
      <small>其他项目须手动引用并确认派发。撤回仅阻止继续使用，不能收回已经发送的文字。</small>
      <div className="lr-toolbar">
        <button tabIndex={0} type="button" onClick={()=>{show(undefined);choose([])}}>取消共享</button>
        <button tabIndex={0} type="button" disabled={!selected.length} onClick={()=>void handle(true)}>确认共享所选步骤</button>
      </div>
    </fieldset>}
  </div>
}

export function ManageMethods({ projectId }: { projectId:number }) {
  const [page,show]=useState<MethodPage>()
  const [pending,select]=useState<OwnedMethod>()
  const [notice,report]=useState('')
  const [busy,wait]=useState(false)
  const lock=useRef(false)
  async function load(offset=0,withdraw?:OwnedMethod) {
    if (lock.current) return
    lock.current=true
    wait(true)
    report('')
    select(undefined)
    try {
      if (withdraw) await withdrawMethod(projectId,withdraw)
      show(await ownedMethods(projectId,offset))
      if (withdraw) report('已撤回，引用此方法的旧预览已失效。')
    } catch(e) {
      show(undefined)
      report(problem(e,'暂时无法核对已共享方法，请重新读取。'))
    } finally {
      wait(false)
      lock.current=false
    }
  }
  return <div className="wf-stack">
    <button tabIndex={0} type="button" aria-expanded={!!page} disabled={busy}
      onClick={()=>{if (page) {show(undefined);select(undefined);report('')} else void load()}}>
      {page ? '收起已共享方法' : '管理已共享方法'}
    </button>
    {notice && <small role="status">{notice}</small>}
    {page && <fieldset className="wf-stack" disabled={busy}>
      <legend>本项目向本机其他项目共享的方法</legend>
      {!page.items.length && <small>本项目还没有共享方法。</small>}
      {page.items.map(item=><div key={item.id} className="wf-note wf-stack">
        <strong>流程 #{item.flow.id} · 版本 {item.flow.revision} · {item.active ? '共享中' : '源版本已失效'}</strong>
        <p className="wf-text">{item.body}</p>
        {pending?.id === item.id ? <>
          <small>撤回后，其他项目不能继续使用该方法。已发出的内容无法收回。</small>
          <div className="lr-toolbar">
            <button tabIndex={0} type="button" onClick={()=>select(undefined)}>保留共享</button>
            <button tabIndex={0} type="button" className="wf-danger" onClick={()=>void load(0,item)}>确认撤回共享</button>
          </div>
        </> : <button tabIndex={0} type="button" onClick={()=>select(item)}>撤回共享</button>}
      </div>)}
      <div className="lr-toolbar">
        <button tabIndex={0} type="button" onClick={()=>void load()}>刷新共享状态</button>
        {page.offset>0 && <button tabIndex={0} type="button" onClick={()=>void load(page.offset-12)}>上一页</button>}
        {page.more && <button tabIndex={0} type="button" onClick={()=>void load(page.offset+12)}>下一页</button>}
      </div>
    </fieldset>}
  </div>
}
