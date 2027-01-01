import { useRef, useState } from 'react'
import type { InputSourceCheck, Ref, NoteOption, NotePage, NotePick } from './contract'
import { inputSources, problem, projectNotes, readNotes } from './host'
import { lengthOf } from './model'
import { Stamp, TextField } from './Parts'

type Picks = { projectId: number; items: NotePick[]; change?: (items: NotePick[]) => void }

function Selection({ projectId, item, remove }: {
  projectId: number; item: NotePick; remove?: (() => void) | undefined
}) {
  const [body, show] = useState('')
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  async function inspect() {
    if (body) return show('')
    wait(true)
    fail('')
    try { show(await readNotes(projectId, item)) }
    catch (e) { fail(problem(e, '无法读取这个版本。请重新核对项目资料。')) }
    finally { wait(false) }
  }
  return <div className="wf-stack">
    <div className="wf-line">
      <code title={item.id}>{item.id.slice(0, 8)}</code>
      <small>版本 {item.version} · {item.mode === 'full' ? '全文' : '首句摘录'}</small>
      <button tabIndex={0} type="button" disabled={busy} onClick={() => void inspect()}>
        {busy ? '核对中…' : body ? '收起资料' : '核对资料'}</button>
      {remove && <button tabIndex={0} type="button" onClick={remove}>移除引用</button>}
    </div>
    {error && <p role="alert" className="wf-error">{error}</p>}
    {body && <pre className="wf-text">{body}</pre>}
  </div>
}

export function SelectionList({ projectId, items, change }: Picks) {
  return <>{items.map(item => <Selection key={[projectId,item.id,item.version,item.stamp,item.mode].join('/')}
    projectId={projectId} item={item} remove={change ? () => change(items.filter(p => p.id !== item.id)) : undefined} />)}</>
}

// The caller remounts this check on a change of project, revision or node.
// A successful read is a dated observation. Dispatch checks the inputs again.
export function InputSources({projectId,flow,nodeId,items,disabled}: {
  projectId: number; flow: Ref; nodeId: string; items: NotePick[]; disabled: boolean
}) {
  const [receipt, show] = useState<InputSourceCheck>()
  const [busy, wait] = useState(false)
  const [failed, fail] = useState(false)
  const lock = useRef(false)
  async function inspect() {
    if (lock.current || disabled) return
    lock.current = true
    show(undefined)
    fail(false)
    wait(true)
    try { show(await inputSources(projectId,flow,nodeId,items)) }
    catch { fail(true) }
    finally { wait(false); lock.current = false }
  }
  return <div className="wf-stack">
    <div className="wf-line">
      <button tabIndex={0} type="button" disabled={disabled || busy} onClick={inspect}>
        {busy ? '正在核对来源…' : '核对引用来源'}</button>
      {receipt && <small>核对于 <Stamp time={receipt.checkedAt} /> · 发送前将重新核对</small>}
    </div>
    {failed && <small role="alert">无法核对引用来源。请刷新并检查所选资料的版本与验收状态。</small>}
    {receipt?.items.map(item => <div key={item.id} className="wf-stack">
      <strong>资料 <code title={item.id}>{item.id.slice(0,8)}</code> · 版本 {item.version}</strong>
      {!item.sources.length && <small>未关联本项目的工作流摘录</small>}
      {item.sources.map(s => <small key={s.entryId}>
        流程 #{s.flowId} · {s.nodeId} · 第 {s.attempt} 次 · {s.entryId === item.id ? '直接摘录' : '摘要来源'}{' '}
        <code title={s.entryId}>{s.entryId.slice(0,8)}</code> · 版本 {s.version}
      </small>)}
    </div>)}
  </div>
}

function Search({ projectId, items, change }: Required<Picks>) {
  const [query, setQuery] = useState('')
  const [methods, setMethods] = useState(false)
  const [result, save] = useState<NotePage | null>(null)
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const lock = useRef(false)
  async function load(offset = 0, shared = methods) {
    if (lock.current || lengthOf(query) > 80) return
    lock.current = true
    save(null)
    wait(true)
    fail('')
    setMethods(shared)
    try { save(await projectNotes(projectId, query.trim(), offset, shared)) }
    catch (e) { fail(problem(e, '无法核对这个项目的资料，请刷新后再试。')) }
    finally { lock.current = false; wait(false) }
  }
  function choose(row: NoteOption, mode: NotePick['mode']) {
    const { id, version, stamp } = row
    const pick = { id, version, stamp, mode }
    if (items.some(p => p.id === id)) change(items.map(p => p.id === id ? pick : p))
    else if (items.length < 8) change([...items, pick])
  }
  return <fieldset className="wf-stack" disabled={busy}>
    <legend>选取资料与方法</legend>
    <small>只引用当前版本。首句摘录在本机生成，最多 120 字。仅人工存入的已验收工作流摘录可直接引用。普通会话摘录请用项目交接单独确认。资料变更后请重新选择。</small>
    <TextField label="搜索正文或类别" value={query} limit={80} hint="留空查看最近的记录"
      onChange={value => { save(null); fail(''); setQuery(value) }} />
    <div className="wf-line">
      <button tabIndex={0} type="button" disabled={lengthOf(query) > 80} onClick={() => void load(0,false)}>
        {busy && !methods ? '正在查找…' : '查找项目资料'}</button>
      <button tabIndex={0} type="button" disabled={lengthOf(query) > 80} onClick={() => void load(0,true)}>
        {busy && methods ? '正在查找…' : '查找脱敏方法'}</button>
      {result && result.offset > 0 && <button tabIndex={0} type="button" onClick={() => void load(result.offset - 12)}>上一页</button>}
      {result?.more && <button tabIndex={0} type="button" onClick={() => void load(result.offset + 12)}>下一页</button>}
    </div>
    {error && <p role="alert" className="wf-error">{error}</p>}
    {methods && result && <small>只显示其他项目主动共享的通用核对步骤。没有引用原项目内容，撤回或来源版本变化后不能继续派发。</small>}
    {result && !result.items.length && <p>{methods ? '没有找到可用的共享方法。' : '没有找到可引用的记录。可先在项目资料里保存人工记录。'}</p>}
    {result?.items.map(row => {
      const current = items.find(item => row.id === item.id)
      const picked = current?.stamp === row.stamp && current.version === row.version
      const full = !current && items.length >= 8
      if (methods) return <section key={row.id} className="wf-stack wf-note">
        <strong>{row.category} · {row.source} · 版本 {row.version}</strong>
        <p className="wf-text">{row.body}</p>
        <button tabIndex={0} type="button" disabled={full || picked} onClick={() => choose(row,'full')}>引用脱敏方法</button>
      </section>
      return <section key={row.id} className="wf-stack wf-note">
        <strong>{row.category} · {row.source} · 版本 {row.version}</strong>
        <small>{row.id.slice(0,8)}{row.updatedAt !== undefined && <> · <Stamp time={row.updatedAt} /></>}</small>
        {current && !picked && <p>已选版本不同，核对后可替换。</p>}
        <p className="wf-text">{row.extract}</p>
        <button tabIndex={0} type="button" disabled={full || (picked && current.mode === 'extract')}
          onClick={() => choose(row, 'extract')}>引用首句摘录</button>
        <details>
          <summary>核对全文 · {lengthOf(row.body)} 字</summary>
          <pre className="wf-text">{row.body}</pre>
          <button tabIndex={0} type="button" disabled={full || (picked && current.mode === 'full')}
            onClick={() => choose(row, 'full')}>引用全文</button>
        </details>
      </section>
    })}
  </fieldset>
}

export function ProjectNotes(props: Required<Picks>) {
  const [open, toggle] = useState(false)
  return <div className="wf-stack">
    <div className="wf-line">
      <button type="button" tabIndex={0} aria-expanded={open} onClick={() => toggle(!open)}>
        {open ? '收起资料选择' : '引用项目资料'}</button>
      <small>已选 {props.items.length} / 8 · 发送前核对原文</small>
    </div>
    <SelectionList {...props} />
    {open && <Search {...props} />}
  </div>
}
