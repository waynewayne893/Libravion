import { Channel, invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Cable, Check, Database, FileText, Folder, FolderPlus, MessageSquare, Moon, Pencil, Plus, Sun, Trash2 } from 'lucide-react'
import darkMark from '../../../docs/assets/brand/libravion-mark-dark.svg'
import lightMark from '../../../docs/assets/brand/libravion-mark-light.svg'
import { type Catalog, effortPlaceholder, type ModelSpec, selectEffortOnModelChange, validateSelection } from './models'
import { eventCursor, sessionChoice, type RuntimeEvent } from './runtime'
import { Dialog } from './parts'
import './desktop.css'

type Item = { id: number, name: string }
type Resource = Item & { text: string }
type Snapshot = {
  projects: Item[], sessions: Item[], resources: Resource[]
  project: number | null, session: number | null
  turns: { id: number, prompt: string, reply: string | null, model: string | null,
    requestedEffort: string | null, effectiveEffort: string | null,
    state: 'completed' | 'unknown' | 'pending' | 'note' }[]
}
type Adapter = { executable: string | null, warning: string | null, blocked: boolean }
const titles = {
  project: '新建项目', session: '新建会话', resource: '添加项目资源',
  renameProject: '重命名项目', renameSession: '重命名会话', removeResource: '移除资源',
  connect: '连接 Codex', send: '确认发送',
}
type Modal = keyof typeof titles
const read = (edit?: object) => invoke<Snapshot>('workspace', { edit: edit ?? null })

export function Desktop() {
  const [data, setData] = useState<Snapshot>()
  const [adapter, setAdapter] = useState<Adapter>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [modal, setModal] = useState<Modal>()
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [resource, setResource] = useState<Resource>()
  const [catalogEpoch, setCatalogEpoch] = useState<number | null>(null)
  const [models, setModels] = useState<ModelSpec[]>([])
  const [choices, setChoices] = useState<Record<number,{model:string,effort:string}>>({})
  const runtime = useRef('')
  const active = useRef('')
  const [activity, setActivity] = useState('')
  const [drafts, setDrafts] = useState<Record<number,string>>({})
  const [delta, setDelta] = useState('')
  const [light, setLight] = useState(() => localStorage.getItem('libravion.theme') === 'light')
  const end = useRef<HTMLDivElement>(null)
  const working = useRef(false)
  const project = data?.projects.find(p => p.id === data.project)
  const session = data?.sessions.find(s => s.id === data.session)
  const first = models[0]?.model ?? ''
  const choice = sessionChoice(choices,session?.id,data?.turns ?? [],{
    model:first, effort:selectEffortOnModelChange(models,first)
  })
  const model = models.some(m => m.model === choice.model) ? choice.model : ''
  const effort = validateSelection(models,model,choice.effort || null).ok ? choice.effort : ''
  const currentModel = models.find(m => m.model === model)
  const selection = validateSelection(models, model, effort || null)
  const draft = session ? drafts[session.id] ?? '' : ''
  const unresolved = data?.turns.some(t => ['pending','unknown'].includes(t.state))
  useEffect(() => {
    let current = true
    read().then(db => {
      if (current) setData(db)
    }).catch(e => { if (current) setError(String(e)) })
    return () => { current = false }
  }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark'
    localStorage.setItem('libravion.theme', light ? 'light' : 'dark')
  }, [light])
  useEffect(() => { end.current?.scrollIntoView() }, [data, delta])

  function open(kind: Modal, initial = '') {
    if (kind === 'connect') {
      setAdapter(undefined)
      invoke<Adapter>('adapter').then(setAdapter).catch(e => setError(String(e)))
    }
    setError(''); setName(initial); setText(''); setModal(kind)
  }
  async function run(label: string, fn: () => Promise<void>) {
    if (working.current) return
    working.current = true
    setBusy(label); setError('')
    try { await fn(); setModal(undefined) }
    catch (e) { setError(String(e)) }
    finally { working.current = false; setBusy(''); setDelta('') }
  }
  const save = (edit: object) => run('正在保存', async () => { setData(await read(edit)) })
  const select = (project: number | null, session: number | null = null) => save({ kind:'select', project, session })
  function update(value: string) {
    if (session) setDrafts(prev => ({...prev, [session.id]: value}))
  }
  function selectModel(nextModel: string, nextEffort = selectEffortOnModelChange(models, nextModel)) {
    if (session) setChoices(prev => ({...prev,[session.id]:{model:nextModel,effort:nextEffort}}))
  }
  function clearConnection() {
    runtime.current = ''
    setModels([])
    setCatalogEpoch(null)
    setActivity('')
  }
  function disconnect() {
    return run('正在断开',async () => {
      await invoke('disconnect',{runtimeId:runtime.current})
      clearConnection()
    })
  }
  function confirm(kind: Modal) {
    if (kind === 'connect') return run('正在发现模型', async () => {
      const events = new Channel<RuntimeEvent>()
      const accept = eventCursor()
      events.onmessage = event => {
        const result = accept(event)
        if (result === 'ignored' || event.runtimeId !== runtime.current) return
        if (result === 'gap') setError('事件有缺口，请核对本地记录。')
        if (event.kind === 'runtime.disconnected') {
          clearConnection()
          return
        }
        if (event.kind === 'process.unknown') setError('子进程退出待确认')
        if (!active.current || event.requestId !== active.current) return
        const labels: Record<string,string> = {
          'session.checking':'正在检查会话', 'account.checked':'已核验登录',
          'resource.checked':'已核验普通额度', 'models.checked':'已核验模型',
          'thread.resumed':'已接续原生线程', 'thread.started':'已建立原生线程',
          'turn.started':'原生轮次已开始', 'provider.activity':'正在接收消息'
        }
        const label = labels[event.kind]
        if (label) setActivity(label)
        if (event.kind === 'text.delta' && event.data?.text) {
          const part = event.data.text
          setDelta(prev => prev + part)
        }
      }
      const catalog = await invoke<Catalog>('connect',{events})
      runtime.current = catalog.runtimeId
      setCatalogEpoch(catalog.epoch)
      setModels(catalog.models)
    })
    if (kind === 'send' && session) return run('等待 Codex 回复', async () => {
      if (catalogEpoch === null) throw new Error('请先连接 Codex')
      if (!selection.ok) throw new Error(selection.reason)
      setModal(undefined)
      active.current = crypto.randomUUID()
      try {
        await invoke('send_text', {
          session: session.id, runtimeId:runtime.current, requestId:active.current,
          catalogEpoch, model, effort: selection.effort, prompt: draft,
        })
        update('')
      } finally {
        active.current = ''
        setActivity('')
        setData(await read())
      }
    })
    if (kind === 'project') return save({kind, name})
    if (kind === 'session') return save({kind, name, project:data?.project})
    if (kind === 'resource') return save({kind, name, text, project:data?.project})
    if (kind === 'removeResource') return save({kind, project:data?.project, id:resource?.id})
    return save({kind, name, id:kind === 'renameProject' ? project?.id : session?.id})
  }
  if (!data) return <div className="loading">{error || '正在读取本地工作区…'}</div>
  const entry = modal && !['connect','send','removeResource'].includes(modal)
  return <div className="app native">
    <header>
      <div className="brand"><img alt="" src={light ? lightMark : darkMark}/>Libravion<code>本地</code></div>
      <strong>Workspace</strong><span className="crumb">{project?.name ?? '独立会话'}</span>
      <button className="outline" disabled={!!busy} onClick={() => models.length ? disconnect() : open('connect')}>
        <Cable/>{models.length ? '断开 Codex' : '连接 Codex'}</button>
      <button className="icon" aria-label="切换主题" onClick={() => setLight(!light)}>{light ? <Moon/> : <Sun/>}</button>
    </header>
    <aside className="library">
      <button className="primary" disabled={!!busy} onClick={() => open('project')}><FolderPlus/>新建项目</button>
      <h3>工作空间</h3>
      <button aria-pressed={!project} disabled={!!busy} onClick={() => select(null)}><MessageSquare/>独立会话</button>
      {data.projects.map(p => <button key={p.id} aria-pressed={project?.id === p.id} disabled={!!busy}
        onClick={() => select(p.id)}><Folder/><span>{p.name}</span></button>)}
      <div className="between"><h3>当前会话</h3><button aria-label="添加会话" className="icon" disabled={!!busy}
        onClick={() => open('session')}><Plus/></button></div>
      {data.sessions.map(s => <button key={s.id} disabled={!!busy} aria-pressed={session?.id === s.id}
        onClick={() => select(data.project,s.id)}><MessageSquare/><span>{s.name}</span></button>)}
      {!data.sessions.length && <small>这里还没有会话</small>}
    </aside>
    <div className="body">
      <div className="native-bar">
        <strong>{project?.name ?? '独立会话'}</strong>
        {project && <button className="icon" aria-label="重命名项目" disabled={!!busy}
          onClick={() => open('renameProject',project.name)}><Pencil/></button>}
        <button className="outline" disabled={!!busy} onClick={() => open('session')}><Plus/>新建会话</button>
      </div>
      {error && !modal && <div role="alert">{error}</div>}
      <div className="columns">
        <div className="chat">
          <main>
            {!session ? <div className="welcome">
              <MessageSquare/><h1>{project ? '开始项目会话' : '开始一段独立会话'}</h1>
              <p>会话记录保存在此设备。连接 Codex 前，可以先记录本地笔记。</p>
              <button className="primary" disabled={!!busy} onClick={() => open('session')}><Plus/>创建会话</button>
            </div> : <>
              <div className="tags"><h1>{session.name}</h1><button aria-label="重命名会话" className="icon" disabled={!!busy}
                onClick={() => open('renameSession',session.name)}><Pencil/></button></div>
              {!data.turns.length && <p>尚无消息。笔记和项目资源只保存在本地。</p>}
              {data.turns.map(t => <article key={t.id}>
                <small>{t.state === 'note' ? '本地笔记' : '你'}</small><div>{t.prompt}</div>
                {t.reply && <>
                  <small>
                    Codex · {t.model}
                    {t.effectiveEffort ? ` · 思考 ${t.effectiveEffort}` : t.requestedEffort ? ` · 请求思考 ${t.requestedEffort}（生效值未返回）` : ''}
                  </small>
                  <div>{t.reply}</div>
                </>}
                {['unknown','pending'].includes(t.state) && <p role="alert">
                  {t.requestedEffort ? `请求思考强度：${t.requestedEffort} · ` : ''}发送结果待核对，已暂停本会话的后续发送。
                  {t.state === 'unknown' && models.length > 0 && <button disabled={!!busy}
                    onClick={() => run('正在核对',async () => {
                      await invoke('reconcile',{runtimeId:runtime.current,session:session.id})
                      if (draft.trim() === t.prompt) update('')
                      setData(await read())
                    })}>核对原生记录</button>}
                </p>}
              </article>)}
              {busy === '等待 Codex 回复' && <article><small>Codex · {model}{selection.ok && selection.effort ? ` · 请求思考 ${selection.effort}` : ''}</small><div>{delta || activity || busy}</div></article>}
              <div ref={end}/>
            </>}
          </main>
          {session && <section className="compose panel">
            <textarea aria-label="消息" value={draft} placeholder="写下笔记，或发送给 Codex…" disabled={!!busy}
              maxLength={10000} onChange={e => update(e.target.value)}/>
            <div className="actions">
              <select aria-label="模型" disabled={!models.length || !!busy} value={model} onChange={e => selectModel(e.target.value)}>
                {!model && <option value="">{models.length ? '请重新选择模型' : '未连接 Codex'}</option>}
                {models.map(m => <option key={m.model} value={m.model}>{m.displayName === m.model ? m.model : `${m.displayName} (${m.model})`}</option>)}
              </select>
              <select
                aria-label="思考强度"
                disabled={!models.length || !!busy || currentModel?.reasoningCapability !== 'supported'}
                value={effort}
                onChange={e => selectModel(model,e.target.value)}
              >
                {currentModel?.reasoningCapability === 'supported'
                  ? <>
                    {!effort && <option value="">请选择思考强度</option>}
                    {currentModel.supportedReasoningEfforts.map(opt => (
                      <option key={opt.value} value={opt.value} title={opt.description}>
                        {opt.value === currentModel.defaultReasoningEffort ? `${opt.value}（默认）` : opt.value}
                      </option>
                    ))}
                  </>
                  : <option value="">{effortPlaceholder(currentModel)}</option>}
              </select>
              <button disabled={!draft.trim() || !!busy} onClick={() => run('正在保存', async () => {
                setData(await read({kind:'note',session:session.id,text:draft})); update('')
              })}><FileText/>存为笔记</button>
              <button className="primary" disabled={!draft.trim() || !!busy || catalogEpoch === null || !selection.ok || unresolved}
                onClick={() => open('send')}>发送<ArrowUp/></button>
            </div>
          </section>}
        </div>
        {project && <section className="resources">
          <div className="between"><h2>项目资源 · {data.resources.length}</h2><button aria-label="添加资源" className="icon"
            disabled={!!busy} onClick={() => open('resource')}><Plus/></button></div>
          <p>可保存文本或链接，不会自动发送给模型。</p>
          {data.resources.map(r => <details key={r.id}>
            <summary>{r.name}</summary><div>{r.text}</div>
            <button className="outline" disabled={!!busy} onClick={() => {setResource(r); open('removeResource')}}><Trash2/>移除</button>
          </details>)}
        </section>}
      </div>
    </div>
    <footer><Database/>SQLite · 本机<span>{busy || (models.length ? '已发现 ' + models.length + ' 个模型' : '未连接')}</span>
      <span>{data.turns.length} 条记录</span></footer>
    {modal && <Dialog title={titles[modal]} close={() => {if (!busy) setModal(undefined)}}>
      <form className="edit" onSubmit={e => {e.preventDefault(); confirm(modal)}}>
        {entry && <label>名称<input autoFocus required maxLength={80} value={name} onChange={e => setName(e.target.value)}/></label>}
        {modal === 'resource' && <label>内容<textarea required maxLength={20000} value={text} onChange={e => setText(e.target.value)}/></label>}
        {modal === 'removeResource' && <p>将从本地项目中移除「{resource?.name}」，此操作无法撤销。</p>}
        {modal === 'connect' && <><p>将启动下列程序，使用已有登录状态获取模型列表。请确认路径可信。</p>
          {adapter?.warning && !error && <p role="alert">{adapter.warning}</p>}
          <code>{!adapter ? '正在检查本机运行环境…' : adapter.executable ?? '未找到原生程序，请通过 LIBRAVION_CODEX_EXE 指定 codex.exe 绝对路径后重启。'}</code></>}
        {modal === 'send' && <><p>仅将这条消息发给 {model}（{selection.ok && selection.effort ? `思考强度：${selection.effort}` : effortPlaceholder(currentModel)}），继续当前 Codex 线程并消耗已有额度。原生运行时也会保留线程。连接会保留至手动断开或空闲 15 分钟。</p>
          <div className="preview">{draft}</div></>}
        {error && <div role="alert">{error}</div>}
        <button className="primary" disabled={!!busy || (entry && !name.trim()) || (modal === 'resource' && !text.trim()) ||
          (modal === 'connect' && (!adapter?.executable || adapter.blocked))}><Check/>{busy || (modal === 'send' ? '确认发送一次' : modal === 'connect' ? '确认连接' : modal === 'removeResource' ? '确认移除' : '保存')}</button>
      </form>
    </Dialog>}
  </div>
}
