import { useRef, useState } from 'react'
import { PatternSummary, scopes } from './MethodLibrary'
import { matchesShape } from './collaboration'
import type { Domain, Flow, MethodPage, MethodPreview, OwnedMethod, Topic } from './contract'
import { methodPreview, ownedMethods, problem, shareMethod, withdrawMethod } from './host'
import { reference } from './model'

export function ShareMethod({ flow, disabled }: { flow:Flow; disabled:boolean }) {
  const [preview,show]=useState<MethodPreview>()
  const [selected,choose]=useState<Topic[]>([])
  const [structure, include]=useState(false)
  const [scope, setScope]=useState<Domain | ''>('')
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
        const consent = structure && preview.pattern ? { edition:preview.pattern.edition, scope:scope || null } : undefined
        await shareMethod(flow.projectId,preview,topics,consent)
        show(undefined)
        report(consent ? '已保存到星座方法库，并向本机其他项目共享所选步骤和结构。可在「管理已共享方法」撤回。' :
          '已向本机其他项目共享所选步骤。可在工作流列表的「管理已共享方法」撤回。')
      } else {
        const p = await methodPreview(flow.projectId,reference(flow))
        if (p.pattern && (!matchesShape(p.pattern.template, flow.definition) ||
          !p.pattern.outputs.every((v,i) => JSON.stringify(v) === JSON.stringify(flow.definition.nodes[i]?.outputs ?? [])))) {
          throw new Error('Unexpected collaboration structure')
        }
        include(false)
        setScope('')
        show(p)
      }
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
      {preview.pattern && <>
        <label className="wf-check">
          <input type="checkbox" aria-label="同时保存星座结构" checked={structure} onChange={e => include(e.target.checked)} />
          同时保存星座结构，供本机各项目复用
        </label>
        {structure && <>
          <PatternSummary pattern={preview.pattern} />
          <label>适用场景
            <select aria-label="适用场景" value={scope} onChange={e => setScope(e.target.value as Domain | '')}>
              <option value="">通用协作</option>
              {Object.entries(scopes).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <small>仅共享上列角色、依赖、交付类型、适用场景及勾选的步骤。复用时要另填目标和验收要求。撤回后不再提供新副本，已保存的独立草稿会保留。</small>
        </>}
      </>}
      <small>其他项目须手动引用并确认派发。撤回仅阻止继续使用，不能收回已经发送的文字。</small>
      <div className="lr-toolbar">
        <button tabIndex={0} type="button" onClick={()=>{show(undefined);choose([])}}>取消共享</button>
        <button tabIndex={0} type="button" disabled={!selected.length} onClick={()=>void handle(true)}>{structure ? '确认共享步骤与星座结构' : '确认共享所选步骤'}</button>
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
