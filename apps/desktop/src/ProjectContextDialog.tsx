import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, History, Plus, Quote, X } from 'lucide-react'
import { HandoffGuide, prepareBrief } from './HandoffGuide'
import { AGENT_DISPLAY_NAMES } from './agentCapability'
import {
  categories, contextRequest, discardApproval, reference,
  type Category, type ContextPreview, type ContextRef, type Destination, type Entry, type HandoffBrief, type HandoffMode,
  type ContextFolder, type ProjectHandoff, type ProjectRecords, type SessionResource, type Source, type Sources, type TransferPreview,
} from './projectContextModel'
import {
  confirmTransfer, FileConfirmation, FileReview, noTransferChoice, ProjectFiles, reviewTransfer,
} from './ProjectContextTransfer'

import { ProjectSessionResources, sessionCatalog, withDetails, type Catalog } from './ProjectSessionResources'

type Props = {
  projectId: number
  destination: Destination | null
  attached: ProjectHandoff | null
  onAttach: (value: ProjectHandoff) => void
  onDetach: () => void
  onClose: () => void
  onNewInProject?: (() => void) | undefined
}

type Page =
  | { type: 'list' | 'attached' }
  | { type: 'edit'; entry: Entry | null }
  | { type: 'delete'; entry: Entry }
  | { type: 'history'; versions: Entry[] }
  | { type: 'origins'; versions: Entry[]; sources: Entry[] }
  | { type: 'source'; choices: Sources }
  | { type: 'transfer'; folder: ContextFolder; preview: TransferPreview }
  | { type: 'summary' | 'preview'; data: ContextPreview; items: ContextRef[] }

const titles = {
  list: '项目上下文', edit: '项目记录', delete: '删除记录', history: '版本历史', origins: '生成摘要时的记录',
  source: '从会话摘录', summary: '确认交接摘要', preview: '交接预览', attached: '本次交接', transfer: '文件预览',
}
const transferTitles = { file: '核对项目文件引用', import: '导入 Markdown', export: '导出 Markdown', git: '预览 Git 引用' }

function originText(row: Entry) {
  const origin = row.origin
  switch (origin.kind) {
    case 'excerpt': {
      const { agentId, sessionId, side, turn } = origin.source
      return AGENT_DISPLAY_NAMES[agentId] + ' · 会话 ' + sessionId + ' · 消息 ' + turn +
        (side === 'human' ? ' · 我的提问' : ' · Agent 回复')
    }
    case 'summary': return '从 ' + origin.items.length + ' 条记录生成并确认'
    case 'markdown': return '导入自 .libravion/CONTEXT.md · SHA-256 ' + origin.digest.slice(0, 12)
    case 'git': return '已确认的 Git 工作树快照'
    case 'edited': return '手动修订'
    case 'deleted': return '已删除'
    default: return '手动添加'
  }
}

function Revision({ row }: { row: Entry }) {
  const date = new Date(row.updatedAt)
  return (
    <div className="pc-entry">
      <div className="pc-metadata">
        <strong>{categories[row.category]}</strong>
        <span>第 {row.version} 版</span>
        <time dateTime={date.toISOString()}>{date.toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' })}</time>
      </div>
      {row.body && <div className="pc-body">{row.body}</div>}
      <small>{originText(row)}</small>
      {row.publication && <small>工作流 #{row.publication.flow} · {row.publication.node} · 第 {row.publication.attempt} 次 · 人工确认摘录</small>}
      {row.publicationUnavailable && <small>无法核对成果来源，请先检查原记录。</small>}
    </div>
  )
}

export function ProjectContextDialog({ projectId, destination: base, attached, onClose, onAttach, onDetach, onNewInProject }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const pane = useRef<HTMLDivElement>(null)
  const composing = useRef(false)
  const generation = useRef(0)
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [transferChoice, setTransferChoice] = useState(noTransferChoice)
  const [records, setRecords] = useState<ProjectRecords | null>(null)
  const [page, setPage] = useState<Page>({ type: attached ? 'attached' : 'list' })
  const [selected, setSelected] = useState<ContextRef[]>([])
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [resources, setResources] = useState<SessionResource[]>([])
  const [mode, setMode] = useState<HandoffMode>('continue')
  const [brief, setBrief] = useState<HandoffBrief>({})
  const independent = mode === 'independent'
  const notes = prepareBrief(independent ? {} : brief)
  // Build a fresh allowlist for this preview. In independent mode neither
  // hidden selections nor previous notes can enter any of the three requests.
  const destination: Destination | null = base && {
    agentId: base.agentId, modelId: base.modelId, text: base.text, route: base.route,
    ...(mode !== 'continue' ? { purpose: mode } : {}),
    ...(!independent && resources.length ? { resources } : {}),
    ...(notes.count ? { brief: notes.brief } : {}),
  }
  const [category, setCategory] = useState<Category>('goal')
  const [body, setBody] = useState('')
  const [choice, setChoice] = useState('')
  const [side, setSide] = useState<Source['side']>('agent')
  const [loaded, setLoaded] = useState<{ source: Source; text: string } | null>(null)
  const [showRemoved, setShowRemoved] = useState(false)

  // Detached controls cannot start writes, including an old view of A
  // retained while switching from A to B and then back to A.
  let currentView = false
  useLayoutEffect(() => {
    currentView = true
    return () => { currentView = false }
  })

  async function run<T>(work: () => Promise<T>, apply: (response: T) => void) {
    if (!currentView || running.current) return
    const current = ++generation.current
    running.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const response = await work()
      if (generation.current === current) apply(response)
    } catch (reason) {
      if (generation.current === current) {
        setError(typeof reason === 'string' ? reason : '未能核对项目记录，请刷新后重试。')
      }
    } finally {
      if (generation.current === current) {
        running.current = false
        setBusy(false)
      }
    }
  }

  function load(after?: () => Promise<unknown>) {
    void run(async () => {
      const current = generation.current
      if (after) {
        await after()
        if (current !== generation.current) throw new Error('detached')
        // The write has committed. Retire its controls before the next read
        // so a lost refresh cannot offer the same addition a second time.
        setRecords(null)
        setResources([])
        setCatalog(null)
        setPage({ type: 'list' })
        setSelected([])
        setBody('')
        setLoaded(null)
      }
      try {
        const result = await contextRequest(projectId, 'list', {})
        if (result.projectId !== projectId) throw new Error('project mismatch')
        return result
      } catch (reason) {
        if (after) throw '修改已保存，暂时无法刷新列表。请点击刷新。'
        throw reason
      }
    }, result => {
      setRecords(result)
      setSelected([])
      setResources([])
      setCatalog(null)
      setBody('')
      setLoaded(null)
      setPage({ type: 'list' })
    })
  }

  useLayoutEffect(() => {
    const node = dialog.current
    node?.showModal()
    if (!attached) load()
    return () => {
      ++generation.current
      running.current = false
      node?.close()
    }
  }, [])

  useLayoutEffect(() => {
    if (pane.current) pane.current.scrollTop = 0
    if (page.type === 'transfer') return () => discardApproval(projectId, page.preview.data.review.ticket)
    if (page.type !== 'preview' && page.type !== 'summary') return
    return () => discardApproval(projectId, page.data.ticket)
  }, [page, projectId])

  function back() {
    if (busy) return
    if (page.type === 'origins') {
      setPage({ type: 'history', versions: page.versions })
      return
    }
    setLoaded(null)
    setError('')
    setBody('')
    setPage({ type: 'list' })
  }

  function edit(entry: Entry | null) {
    setError('')
    setCategory(entry?.category ?? 'goal')
    setBody(entry?.body ?? '')
    setPage({ type: 'edit', entry })
  }

  function selectSource() {
    void run(() => contextRequest(projectId, 'sources', {}), choices => {
      setPage({ type: 'source', choices })
      setChoice('')
      setSide('agent')
      setLoaded(null)
      setCategory('result')
      setBody('')
    })
  }

  function preview(type: 'summary' | 'preview') {
    if (composing.current || (type === 'preview' && !canPreview)) return
    const items = independent ? [] : selected
    const show = (data: ContextPreview) => setPage({ type, data, items })
    if (type === 'summary') void run(() => contextRequest(projectId, 'summary', { items }), show)
    else if (destination) void run(() => contextRequest(projectId, 'preview', { items, destination }), show)
  }

  function reviewFile(kind: TransferPreview['kind']) {
    const folder = records?.folder
    if (!records?.transfers || !folder?.current) return
    void run(() => reviewTransfer(projectId, folder, kind, selected), preview => {
      if (!preview) return
      setTransferChoice(noTransferChoice)
      setPage({ type: 'transfer', folder, preview })
    })
  }

  function form(excerpt: boolean) {
    return (
      <>
        <label className="pc-field">类别
          <select aria-label="类别" disabled={busy} value={category}
            onChange={event => setCategory(event.target.value as Category)}>
            {Object.entries(categories).filter(([key]) => key !== 'summary' ||
              (page.type === 'edit' && page.entry?.category === 'summary')).map(([key, label]) =>
              <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label className="pc-field">{excerpt ? '摘录内容' : '记录内容'}
          <textarea rows={excerpt ? 3 : 6} value={body} disabled={busy} spellCheck={false}
            aria-label={excerpt ? '摘录内容' : '记录内容'} autoComplete="off"
            placeholder={excerpt ? '在上方选取原文片段，也可以粘贴连续原文。' :
              category === 'reference' ? '写下文件路径、分支或提交号。不会读取文件。' : '写下希望其他 Agent 了解的项目信息。'}
            onChange={event => setBody(event.target.value)} />
        </label>
        <small>请勿写入凭据或敏感内容。保存后可在本机查看版本历史。</small>
        {tooLong && <div role="alert" className="pc-error">内容过长，请精简至 8,192 字节以内。</div>}
      </>
    )
  }

  const tooLong = new TextEncoder().encode(body.trim()).length > 8192
  const active = records?.entries.filter(row => !row.deleted) ?? []
  const removed = records?.entries.filter(row => row.deleted) ?? []
  const canAttach = !!destination?.modelId && !!destination.text && destination.agentId !== 'grok-build'
  const canPreview = canAttach && !!records && !notes.oversized &&
    (independent || !!(selected.length || resources.length || notes.count))
  const recipient = destination
    ? [AGENT_DISPLAY_NAMES[destination.agentId], destination.modelId, destination.route.effort].filter(Boolean).join(' · ')
    : ''
  const hasSummary = selected.some(item => active.find(row => row.id === item.id)?.category === 'summary')
  let content: ReactNode
  let actions: ReactNode
  switch (page.type) {
    case 'list': {
      const materials = independent ? <pre className="pc-preview">{base?.text}</pre> : (
        <>
          <div className="pc-actions">
            <button tabIndex={0} type="button" disabled={busy || !records} onClick={() => edit(null)}><Plus size={15} />添加记录</button>
            <button tabIndex={0} type="button" disabled={busy || !records} onClick={selectSource}><Quote size={14} />从会话摘录</button>
            <button tabIndex={0} type="button" disabled={busy} onClick={() => load()}>刷新</button>
          </div>
          {notice && <p role="status" className="pc-notice">{notice}</p>}
          {records?.transfers && <ProjectFiles folder={records.folder} busy={busy} count={selected.length} onReview={reviewFile} />}
          {records?.sessionResources === true && !onNewInProject && base && base.agentId !== 'grok-build' && <ProjectSessionResources
            catalog={catalog} selected={resources} busy={busy}
            onLoad={() => void run(() => {
              const token = generation.current
              return sessionCatalog(projectId, base.agentId, () => generation.current === token)
            }, result => {
              setCatalog(result)
              setResources([])
            })}
            onDetails={file => { if (catalog) void run(() => withDetails(catalog, file), setCatalog) }}
            onSelect={items => { if (currentView && !running.current) { setResources(items); setError('') } }}
          />}
          {!busy && records && active.length === 0 && !catalog && (
            <div className="pc-empty">
              <strong>留下目标、成果或下一步</strong>
              <span>先添加记录，或从已完成的会话中摘录。切换 Agent 后，勾选要交接的内容。</span>
            </div>
          )}
          {active.map(row => {
            const checked = selected.some(item => item.id === row.id)
            return (
              <article key={row.id} className={'pc-row' + (checked ? ' pc-checked' : '')}>
                <label className="pc-select">
                  <input type="checkbox" checked={checked} disabled={busy || (!checked && selected.length >= 24)}
                    aria-label={'选择' + categories[row.category] + ' · ' + row.body.slice(0, 32)}
                    onChange={() => setSelected(current => checked
                      ? current.filter(item => item.id !== row.id) : [...current, reference(row)])} />
                  <Revision row={row} />
                </label>
                <div className="pc-row-tools">
                  <button tabIndex={0} type="button" disabled={busy} onClick={() => edit(row)}>编辑</button>
                  <button tabIndex={0} type="button" disabled={busy} onClick={() => void run(
                    () => contextRequest(projectId, 'history', { id: row.id }),
                    versions => setPage({ type: 'history', versions }),
                  )}><History size={13} />历史</button>
                  <button tabIndex={0} type="button" disabled={busy} onClick={() => setPage({ type: 'delete', entry: row })}>删除</button>
                </div>
              </article>
            )
          })}
          {!!removed.length && (
            <div className="pc-removed">
              <button tabIndex={0} type="button" aria-expanded={showRemoved} onClick={() => setShowRemoved(!showRemoved)}>
                {showRemoved ? '收起已删除记录' : '查看已删除记录'}（{removed.length}）
              </button>
              {showRemoved && removed.map(row => (
                <button tabIndex={0} key={row.id} type="button" disabled={busy} onClick={() => void run(
                  () => contextRequest(projectId, 'history', { id: row.id }),
                  versions => setPage({ type: 'history', versions }),
                )}>{categories[row.category]} · {new Date(row.updatedAt).toLocaleString('zh-CN')} · 查看历史</button>
              ))}
            </div>
          )}
        </>
      )
      content = (
        <>
          {base && !onNewInProject && base.agentId !== 'grok-build' &&
            <HandoffGuide mode={mode} brief={brief} count={notes.count} busy={busy || !records}
              onMode={value => { if (currentView && !running.current) { setMode(value); setError('') } }}
              onEdit={value => { if (currentView && !running.current) { setBrief(value); setError('') } }} />}
          {materials}
        </>
      )
      actions = (
        <>
          <small>{independent ? '只附本次问题' : resources.length ? '已选 ' + selected.length + ' 条记录、' + resources.length + ' 项资源'
            : selected.length ? '已选 ' + selected.length + ' 条' : notes.count ? '仅使用本次说明' : '默认不附加任何记录'}
            {notes.count > 0 && ' · 说明 ' + notes.count + ' 项'}
            {notes.oversized && ' · 每项最多 8192 字节，整条消息最多 32768 字节。请精简后再预览。'}
            {onNewInProject ? ' · 在项目中新建会话后，可重新选择记录并预览交接。' :
              !canAttach && ' · 选择可用模型并写好消息后可预览交接。'}
            {!independent && hasSummary && ' · 生成摘要时请只选原始记录。'}
          </small>
          <div className="pc-actions">
            {!independent && <button tabIndex={0} type="button" disabled={busy || !selected.length || hasSummary}
              onClick={() => preview('summary')}>生成交接摘要</button>}
            {onNewInProject
              ? <button tabIndex={0} type="button" className="primary" disabled={busy}
                  onClick={() => { if (currentView && !running.current) { onClose(); onNewInProject() } }}>在项目中继续</button>
              : <button tabIndex={0} type="button" className="primary" disabled={busy || !canPreview}
                  onClick={() => preview('preview')}>预览交接</button>}
          </div>
        </>
      )
      break
    }
    case 'transfer':
      content = <FileReview folder={page.folder} preview={page.preview} choice={transferChoice}
        onChoice={setTransferChoice} busy={busy} />
      actions = <FileConfirmation preview={page.preview} choice={transferChoice} busy={busy}
        onConfirm={() => load(async () => {
          const current = generation.current
          try {
            const completed = await confirmTransfer(projectId, page.folder, page.preview, transferChoice)
            if (current === generation.current) setNotice(completed)
          } catch (reason) {
            // The native ticket is one-use even on a conflict or lost reply.
            // Never retry a write against this preview.
            if (current === generation.current) setPage({ type: 'list' })
            throw typeof reason === 'string' ? reason : '无法确认操作结果，请刷新列表并核对文件后再试。'
          }
        })} />
      break
    case 'edit': {
      const previous = page.entry && reference(page.entry)
      content = <>
        {category === 'goal' && <small>可记录项目长期说明和共同约束。每个任务单独选择要引用的版本。</small>}
        {page.entry?.publication && <p>修改后将标为人工修订。原有工作流引用会失效，已发送的内容无法撤回。</p>}
        {form(false)}
      </>
      actions = <button tabIndex={0} type="button" className="primary" disabled={busy || !body.trim() || tooLong}
        onClick={() => load(() => contextRequest(projectId, 'save', { previous, category, body }))}>
        {previous ? '保存修改' : '保存记录'}
      </button>
      break
    }
    case 'delete':
      content = <>
        <Revision row={page.entry} />
        <p>删除后无法再选择这条记录。先前版本会保留在本机历史中。</p>
      </>
      actions = <button tabIndex={0} type="button" className="pc-danger" disabled={busy}
        onClick={() => load(() => contextRequest(projectId, 'delete', { previous: reference(page.entry) }))}>
        确认删除
      </button>
      break
    case 'history':
      content = page.versions.map(row => (
        <article className="pc-row" key={row.version}>
          <Revision row={row} />
          {row.origin.kind === 'summary' && (
            <button tabIndex={0} type="button" disabled={busy} onClick={() => void run(
              () => contextRequest(projectId, 'summarySources', { summary: reference(row) }),
              sources => setPage({ type: 'origins', versions: page.versions, sources }),
            )}>查看摘要来源</button>
          )}
        </article>
      ))
      break
    case 'origins':
      content = <>
        <small>以下是生成这份摘要时使用的历史版本，仅供核对。</small>
        {page.sources.map(row => <article className="pc-row" key={row.id}><Revision row={row} /></article>)}
      </>
      break
    case 'source': {
      const choices = page.choices.sources
      const current = choice && choices[Number(choice)]
      const valid = !!body.trim() && loaded?.text.includes(body.trim())
      content = (
        <>
          <small>仅列出本项目未归档会话中的已完成消息。选择后可查看单条原文。</small>
          {page.choices.previewUnavailable && <small>部分 Agent 的本地记录暂时无法读取，稍后可重新打开。</small>}
          {!choices.length && <p>此项目还没有可摘录的消息。</p>}
          {!!choices.length && (
            <>
              <label className="pc-field">来源消息
                <select aria-label="来源消息" value={choice} disabled={busy} onChange={event => {
                  setChoice(event.target.value)
                  setLoaded(null)
                  setBody('')
                }}>
                  <option value="">选择会话和消息</option>
                  {choices.map((row, i) => <option key={i} value={i}>
                    {AGENT_DISPLAY_NAMES[row.agentId]} · {row.title}（{row.sessionId}） · 消息 {row.turn}
                  </option>)}
                </select>
              </label>
              <div className="pc-actions">
                <select aria-label="摘录角色" value={side} disabled={busy} onChange={event => {
                  setSide(event.target.value as Source['side'])
                  setLoaded(null)
                  setBody('')
                }}>
                  <option value="agent">Agent 回复</option>
                  <option value="human">我的提问</option>
                </select>
                <button tabIndex={0} type="button" disabled={busy || !current} onClick={() => {
                  if (!current) return
                  const { agentId, sessionId, revision, turn } = current
                  const source = { agentId, sessionId, revision, turn, side }
                  void run(() => contextRequest(projectId, 'readSource', { source }),
                    result => setLoaded({ source, text: result.text }))
                }}>查看原文</button>
              </div>
              {loaded && <>
                <label className="pc-field">选中要摘录的文字
                  <textarea aria-label="消息原文" readOnly rows={5} value={loaded.text} onSelect={event => {
                    const input = event.currentTarget
                    if (input.selectionEnd > input.selectionStart) {
                      setBody(input.value.slice(input.selectionStart, input.selectionEnd))
                    }
                  }} />
                </label>
                {form(true)}
                {body.trim() && !valid && <small>请使用这条消息中的连续原文。</small>}
              </>}
            </>
          )}
        </>
      )
      actions = loaded && <button tabIndex={0} type="button" className="primary" disabled={busy || !valid || tooLong}
        onClick={() => load(() => contextRequest(projectId, 'excerpt', { source: loaded.source, category, body }))}>
        确认摘录
      </button>
      break
    }
    case 'summary':
      content = <>
        <p>本机从所选 {page.items.length} 条记录中提取要点，长段落可能截短。请核对后再保存。</p>
        <pre className="pc-preview">{page.data.preview}</pre>
      </>
      actions = <button tabIndex={0} type="button" className="primary" disabled={busy} onClick={() => load(() =>
        contextRequest(projectId, 'confirmSummary', { items: page.items, ...page.data }))}>
        确认保存摘要
      </button>
      break
    case 'preview':
    case 'attached': {
      const review = page.type === 'preview' ? page : null
      content = <>
        <p>接收方为 <strong>{recipient}</strong>。以下是首条消息的完整内容。确认后请在 10 分钟内手动发送。</p>
        {!!(review ? destination?.resources?.length : attached?.destination.resources?.length) &&
          <p>所选资源将以引用文本发送并保留在会话中。请逐行核对，不要发送私人信息或未经许可的内容。</p>}
        <pre className="pc-preview">{review?.data.preview ?? attached?.preview}</pre>
      </>
      actions = review && destination ? (
        <button tabIndex={0} type="button" className="primary" disabled={busy} onClick={() => void run(
          () => contextRequest(projectId, 'confirm', { items: review.items, destination, ...review.data }),
          result => onAttach({ projectId, destination, items: review.items, ticket: result.ticket, preview: review.data.preview }),
        )}>确认附加到本次消息</button>
      ) : (
        <button tabIndex={0} type="button" disabled={busy} onClick={() => { onDetach(); load() }}>移除并重新选择</button>
      )
      break
    }
  }

  return (
    <dialog className="pc-dialog" ref={dialog} aria-label="项目上下文" aria-modal="true"
      onCancel={event => { event.preventDefault(); if (!busy && !composing.current) onClose() }}
      onKeyDown={event => event.stopPropagation()}
      onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }}>
      <div className="pc-shell" aria-busy={busy}>
        <div className="pc-head">
          {page.type !== 'list' && page.type !== 'attached' &&
            <button tabIndex={0} type="button" disabled={busy} onClick={back} aria-label={page.type === 'origins' ? '返回版本历史' : '返回项目记录'}><ArrowLeft size={17} /></button>}
          <h2>{page.type === 'transfer' ? transferTitles[page.preview.kind] : titles[page.type]}</h2>
          <bdi>{records?.name}</bdi>
          <button tabIndex={0} type="button" disabled={busy} aria-label="关闭项目上下文" onClick={onClose}><X size={17} /></button>
        </div>
        <div className="pc-pane" ref={pane}>{content}</div>
        {error && <div role="alert" className="pc-error">{error}</div>}
        {(actions || busy) && <div className="pc-foot">{busy ? <small role="status">正在核对项目记录…</small> : actions}</div>}
      </div>
    </dialog>
  )
}
