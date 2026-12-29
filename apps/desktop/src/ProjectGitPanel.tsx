import { useLayoutEffect, useRef, useState } from 'react'
import { Files, GitBranch, GitCompare, RefreshCw, X } from 'lucide-react'
import { DiffViewer } from './components/DiffViewer'
import { CodeEditorView, detectLanguageFromPath } from './components/CodeEditorView'
import {
  canChangeWorktree, changeLabel, changeWorktree, gitDiff, gitFailure, gitStatus, validBranch,
  findSource, validSourceQuery, previewSource, saveSource, type SourceResults, type SourcePreview,
  reviewDiff, type GitPatch, type GitVerdict,
  recoverWorktree, type GitReport, type GitRecovery, type RecoveryDecision, type WorktreeResult,
} from './projectGit'
import './projectGit.css'

type Props = {
  projectId: number
  boundAtMs: number
  disabled: boolean
  onBusy: (busy: boolean) => void
  onBound: (pending: boolean) => void
}

function Diff({ patch, onClose, onReview, busy }: {
  patch: GitPatch
  onClose: () => void
  onReview: (verdict: GitVerdict) => void
  busy: boolean
}) {
  const review = patch.review
  const ref = useRef<HTMLPreElement>(null)
  useLayoutEffect(() => { ref.current?.focus() }, [patch])
  return (
    <div className="pg-diff">
      <button tabIndex={0} type="button" onClick={onClose}><X size={14} aria-hidden="true" />关闭差异</button>
      <DiffViewer text={patch.text} ariaLabel="文件差异" preRef={ref} onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); onClose() }
      }} />
      {review && <>
        <div className="pg-tabs" role="group" aria-label="本地审阅意见">
          <button tabIndex={0} type="button" aria-pressed={review.verdict === 'accepted'}
            disabled={busy || review.verdict === 'accepted'} onClick={() => onReview('accepted')}>审阅通过</button>
          <button tabIndex={0} type="button" aria-pressed={review.verdict === 'changes'}
            disabled={busy || review.verdict === 'changes'} onClick={() => onReview('changes')}>需修改</button>
          <span aria-live="polite">{review.verdict === 'accepted' ? '此版已通过' :
            review.verdict === 'changes' ? '此版需修改' : '尚未审阅'}</span>
        </div>
        <small>意见仅对应这次查看的差异，不改动文件、不暂存或授权执行。刷新可核对最新改动。</small>
      </>}
    </div>
  )
}

function SourceSearch({ busy, scope, report, run }: {
  busy: boolean
  scope: Pick<Props, 'projectId' | 'boundAtMs'>
  report: GitReport
  run: <T>(label: string, task: () => Promise<T>, done: (value: T) => void, keepOn?: string[]) => Promise<void>
}) {
  const [text, setText] = useState('')
  const [result, setResult] = useState<SourceResults | null>(null)
  const [preview, setPreview] = useState<SourcePreview | null>(null)
  const [saved, setSaved] = useState<number[]>([])
  const query = text.trim()
  const enabled = !busy && validSourceQuery(query)
  function clear() {
    setResult(null)
    setPreview(null)
    setSaved([])
  }
  function search() {
    if (!enabled) return
    clear()
    void run('正在检索本地源码…', () => findSource(scope, report, query), setResult, ['Protected', 'Limit'])
  }
  function review(index: number) {
    if (!result || busy) return
    setPreview(null)
    void run('正在核对摘录来源…', () => previewSource(scope, report, result, query, index), setPreview)
  }
  function save() {
    if (!preview || busy) return
    setPreview(null)
    void run('正在复核并保存摘录…', () => saveSource(scope, preview),
      () => setSaved(previous => [...previous, preview.selection.hit]))
  }
  return <section className="pg-source" aria-label="检索工作树源码">
    <div className="pg-new">
      <label>在本地源码中查找
        <input type="search" autoComplete="off" autoCapitalize="none" spellCheck={false}
          maxLength={128} placeholder="至少两个字符，区分大小写" value={text} disabled={busy}
          onChange={event => { setText(event.currentTarget.value); clear() }}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
            event.stopPropagation()
            event.preventDefault()
            if (!event.repeat) search()
          }} />
      </label>
      <button type="button" tabIndex={0} onClick={search} disabled={!enabled}>查找源码</button>
    </div>
    <small>仅查找 Git 已跟踪的本地源码和 Markdown。跳过隐藏、敏感和不支持的文件。检索不会向 Agent 发送内容。</small>
    {query && !validSourceQuery(query) && <p>请输入至少两个字符，最多 128 字节。</p>}
    {result && <>
      <p role="status">{result.hits.length ? '显示 ' + result.hits.length + ' 处匹配' : '可显示的内容中未找到匹配'}
        {result.limited && '。受文件大小或结果数量限制，仅检查或展示了部分内容'}</p>
      <ul className="pg-list">
        {result.hits.map((hit, hitIndex) => <li key={hit.path + ':' + hit.line}>
          <details>
            <summary tabIndex={0}><bdi>{hit.path}</bdi> · 第 {hit.line} 行</summary>
            {preview?.selection.hit === hitIndex ? <>
              <p>仅保存下面的快照到项目记录。请核对内容和来源，之后需要单独选择才会用于交接。</p>
              <CodeEditorView
                value={preview.text}
                language={detectLanguageFromPath(hit.path)}
                readOnly
                ariaLabel={`${hit.path} 摘录预览`}
                className="pg-excerpt"
              />
              <div className="pg-tabs">
                <button tabIndex={0} type="button" disabled={busy} onClick={save}>确认保存摘录</button>
                <button tabIndex={0} type="button" disabled={busy} onClick={() => setPreview(null)}>取消摘录</button>
              </div>
            </> : <>
              <pre dir="ltr">{hit.lines.map((line, index) =>
                <span key={index} data-match={hit.first + index === hit.line}>
                  <span aria-hidden="true">{hit.first + index} </span>{line}{'\n'}
                </span>)}</pre>
              {saved.includes(hitIndex) ? <small role="status">已保存到项目记录，未发送</small>
                : !report.operation && !report.partial &&
                  <button tabIndex={0} type="button" disabled={busy} onClick={() => review(hitIndex)}>预览项目摘录</button>}
            </>}
          </details>
        </li>)}
      </ul>
    </>}
  </section>
}

const proof = { verified: '身份已核对', missing: '未发现', changed: '有变化或无法核对' }

function WorktreeReview({ data, disabled, decide }: {
  data: GitRecovery
  disabled: boolean
  decide: (decision: RecoveryDecision) => void
}) {
  const git = data.main + '/.git/'
  const rows = [
    ['分支锁', git + 'refs/heads/' + data.branch + '.lock', data.lock],
    ['本地分支', git + 'refs/heads/' + data.branch, data.reference],
    ['工作树目录', data.folder, data.checkout],
    ['Git 登记', git + 'worktrees/' + data.branch, data.registration],
  ] as const
  const published = data.phase === 'published'
  return (
    <section className="pg-recovery" aria-label="工作树恢复">
      <strong>{data.alreadyBound ? '绑定已完成，恢复记录待清理' : '工作树创建待核对'}</strong>
      <p>分支 <bdi>{data.branch}</bdi> · 起点 <code>{data.commit}</code></p>
      <small>以下路径相对于主仓库的上级目录。只读检查不会重试创建。</small>
      <dl>
        {rows.map(([label, path, state]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd><bdi><code>{path}</code></bdi><span data-state={state}>{proof[state]}</span></dd>
          </div>
        ))}
      </dl>
      {data.canFinish ? <p>{published ? '工作树已完整发布，可单独切换项目绑定。' :
        '只补全缺失步骤，再切换项目绑定。已有文件不会被覆盖。'}</p>
        : !data.canClear && <p>暂不允许写入。请核对项目绑定、本地改动、锁和暂存记录，确认后重新检查。</p>}
      {data.canClear && <small>{published ? '仅清理应用中的恢复记录，保留分支、工作树和当前绑定。' :
        '未发现已发布的内容。可以结束本次创建，剩余暂存会单独保留。'}</small>}
      <div className="pg-row">
        {data.canFinish && <button tabIndex={0} type="button" disabled={disabled} onClick={() => decide('finish')}>
          {published ? '确认切换绑定…' : '补全并切换…'}
        </button>}
        {data.canClear && <button tabIndex={0} type="button" disabled={disabled} onClick={() => decide('clear')}>
          {published ? '仅清理恢复记录…' : '归档暂存并结束…'}
        </button>}
      </div>
    </section>
  )
}

export function ProjectGitPanel({ projectId, boundAtMs, disabled, onBusy, onBound }: Props) {
  const [report, setReport] = useState<GitReport | null>(null)
  const [recovery, setRecovery] = useState<GitRecovery | null>(null)
  const [interrupted, setInterrupted] = useState(false)
  const [tab, setTab] = useState<'changes' | 'trees' | 'branches' | 'source'>('changes')
  const [patch, setPatch] = useState<GitPatch | null>(null)
  const [name, setName] = useState('')
  const [notice, setNotice] = useState('')
  const [progress, setProgress] = useState('')
  const mounted = useRef(false)
  const pending = useRef(false)
  const focused = useRef<HTMLButtonElement | null>(null)
  const scope = { projectId, boundAtMs }
  const busy = !!progress || disabled
  const current = report?.trees.find(tree => tree.current)
  const canChange = report && canChangeWorktree(report)

  // Old controls must not start a new request after a refresh or A → B → A.
  let currentView = false
  useLayoutEffect(() => {
    currentView = true
    return () => { currentView = false }
  })
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  async function run<T>(label: string, task: () => Promise<T>, done: (value: T) => void, keepOn: string[] = []) {
    if (!currentView || !mounted.current || pending.current || busy) return
    pending.current = true
    onBusy(true)
    setProgress(label)
    setNotice('')
    setPatch(null)
    try {
      const result = await task()
      if (mounted.current) done(result)
    } catch (e) {
      if (!mounted.current) return
      if (typeof e !== 'string' || !keepOn.includes(e)) {
        setReport(null)
        setRecovery(null)
        if (recovery || e === 'Partial' || e === 'RecoveryBlocked') setInterrupted(true)
        setName('')
      }
      setNotice(gitFailure(e))
    } finally {
      pending.current = false
      if (mounted.current) {
        setProgress('')
        onBusy(false)
      }
    }
  }

  function inspect() {
    void run('正在核对本地改动…', () => gitStatus(scope), value => {
      setReport('recovery' in value ? null : value)
      setRecovery('recovery' in value ? value.recovery : null)
      setInterrupted(false)
      setName('')
    })
  }

  function changed(result: WorktreeResult) {
    if (result === 'cancelled') {
      setNotice('已取消，绑定保持不变。')
      return
    }
    setReport(null)
    setRecovery(null)
    setInterrupted(false)
    setName('')
    if (result === 'cleared') setNotice('恢复记录已处理。项目绑定和已有文件保持不变。')
    else onBound(result === 'pending')
  }

  function decide(decision: RecoveryDecision) {
    if (!recovery) return
    void run('正在复核恢复记录…', () => recoverWorktree(scope, recovery, decision), changed)
  }

  function closePatch() {
    setPatch(null)
    focused.current?.focus()
  }

  function chooseTab(value: typeof tab) {
    setTab(value)
    setPatch(null)
    setNotice('')
  }

  return (
    <div className="project-git" role="group" aria-label="本地 Git" aria-busy={!!progress}>
      <div className="pg-row">
        {current && <strong className="pg-current">
          <GitBranch size={15} aria-hidden="true" />
          <bdi>{current.branch ?? '分离 HEAD'}</bdi>
          <code title={current.commit ?? undefined}>{current.commit?.slice(0, 10) ?? '暂无提交'}</code>
        </strong>}
        <button tabIndex={0} type="button" className="pg-trigger" disabled={busy} onClick={inspect}>
          {report || recovery ? <RefreshCw size={14} aria-hidden="true" /> : <GitCompare size={15} aria-hidden="true" />}
          {recovery ? '重新检查恢复记录' : interrupted ? '检查恢复记录' : report ? '刷新状态' : '查看改动与工作树'}
        </button>
        {report && <button tabIndex={0} type="button" disabled={busy} onClick={() => {
          setReport(null); setName(''); setPatch(null); setNotice(''); setTab('changes')
        }}>收起</button>}
      </div>
      {(progress || notice) && <p role="status">{progress || notice}</p>}
      {recovery && <WorktreeReview data={recovery} disabled={busy} decide={decide} />}
      {report && current && <>
        <div className="pg-tabs">
          <button tabIndex={0} type="button" aria-pressed={tab === 'changes'} disabled={busy} onClick={() => chooseTab('changes')}>
            <Files size={14} aria-hidden="true" />文件改动 {report.changes.length}{report.truncated && '+'}
          </button>
          <button tabIndex={0} type="button" aria-pressed={tab === 'source'} disabled={busy} onClick={() => chooseTab('source')}>
            查找代码
          </button>
          <button tabIndex={0} type="button" aria-pressed={tab === 'branches'} disabled={busy} onClick={() => chooseTab('branches')}>
            本地分支 {report.branches.length}{report.branchesPartial && '+'}
          </button>
          <button tabIndex={0} type="button" aria-pressed={tab === 'trees'} disabled={busy} onClick={() => chooseTab('trees')}>
            <GitBranch size={14} aria-hidden="true" />工作树 {report.trees.length}
          </button>
        </div>
        {report.operation && <p>仓库有操作锁、冲突或进行中的任务。</p>}
        {report.partial && <p>部分工作树无法核对。仅列出可识别的同级登记。</p>}
        {report.hidden > 0 && <p>有 {report.hidden} 条敏感或无法安全检查的路径已隐藏。</p>}
        {report.truncated && <p>仅列出前 {report.changes.length} 项改动。</p>}
        {tab === 'source' && <SourceSearch key={projectId + ':' + boundAtMs + ':' + report.snapshot} busy={busy}
          scope={scope} report={report} run={run} />}
        {tab === 'branches' && <>
          {report.branchesPartial && <p>部分分支无法安全读取或超出列表上限。</p>}
          {!report.branches.length && <p>暂无可显示的本地分支。</p>}
          <ul className="pg-list">
            {report.branches.map(branch => (
              <li key={branch.name} className="pg-row">
                <bdi className="pg-tree">{branch.name}</bdi>
                {branch.name === current.branch && <strong>当前</strong>}
                <code title={branch.commit}>{branch.commit.slice(0, 12)}</code>
              </li>
            ))}
          </ul>
        </>}
        {tab === 'changes' && <>
          {!report.changes.length && <p>{report.hidden || report.operation || report.truncated ? '暂无可展示的文件改动。' : '未发现已跟踪或未跟踪的文件改动。'}</p>}
          <ul className="pg-list">
            {report.changes.map((file, index) => (
              <li key={file.path}>
                <button tabIndex={0} className="pg-file" type="button" disabled={busy}
                  aria-expanded={patch?.change === index} onClick={event => {
                    if (patch?.change === index) { closePatch(); return }
                    focused.current = event.currentTarget
                    void run('正在核对文件差异…', () => gitDiff(scope, report, index),
                      setPatch, ['Protected', 'Limit'])
                  }}>
                  <bdi>{file.path}</bdi>
                  <span>{changeLabel(file.status)}</span>
                </button>
                {patch?.change === index && <Diff patch={patch} busy={busy} onClose={closePatch}
                  onReview={verdict => void run('正在重新核对差异并保存意见…',
                    () => reviewDiff(scope, report, patch, verdict), setPatch)} />}
              </li>
            ))}
          </ul>
          <small>按原始内容和仓库内忽略规则比较，不运行过滤器。选择文件查看差异。</small>
        </>}
        {tab === 'trees' && <>
          {!canChange && <p>请先处理未提交改动、锁或未核对的记录，再创建或切换工作树。</p>}
          <ul className="pg-list">
            {report.trees.map((tree, index) => (
              <li className="pg-row" key={tree.name}>
                <div className="pg-tree">
                  <bdi>{tree.name}</bdi>
                  <small><bdi>{tree.branch ?? '分离 HEAD'}</bdi> · {tree.commit?.slice(0, 10) ?? '暂无提交'}{tree.locked && ' · 已锁定'}</small>
                </div>
                {tree.current ? <strong>当前</strong> : <button tabIndex={0} type="button"
                  disabled={busy || !canChange || tree.locked || !tree.commit}
                  aria-label={'切换到 ' + tree.name}
                  onClick={() => void run('正在核对工作树…', () => changeWorktree(scope, report,
                    { op: 'switch', worktree: index }), changed)}>切换</button>}
              </li>
            ))}
          </ul>
          {canChange && current.commit && <div className="pg-new">
            <label>从当前提交创建工作树
              <input type="text" value={name} disabled={busy} autoComplete="off" autoCapitalize="none"
                maxLength={48} spellCheck={false} placeholder="新分支名，例如 review-1"
                onChange={event => setName(event.currentTarget.value)} />
            </label>
            <button tabIndex={0} type="button" disabled={busy || !validBranch(name)}
              onClick={() => void run('正在核对新工作树…', () => changeWorktree(scope, report,
                { op: 'create', branch: name }), changed, ['Name', 'Collision'])}>创建并切换…</button>
            <small>{name && !validBranch(name)
              ? gitFailure('Name')
              : '将在主仓库旁新建目录。请在系统确认框中核对分支和路径。'}</small>
          </div>}
          <small>仅切换项目的目录绑定，保留原工作树。切换后请重新确认项目交接。</small>
        </>}
      </>}
    </div>
  )
}
