import { useEffect, useRef, type ReactNode } from 'react'
import { Cloud, ExternalLink, Laptop, MessageSquareText, SquareTerminal, X } from 'lucide-react'
import type { Preset, Session, Snapshot } from './workbench'

export function Mark({ preset }: { preset: Preset }) {
  return <span className={'mark ' + preset.color} aria-hidden>{preset.code}</span>
}

export function Environment({ preset }: { preset: Preset }) {
  const [Icon, tone] = preset.env === 'Native Cloud' ? [Cloud, 'blue'] :
    preset.env === 'Local' ? [Laptop, 'local'] : [ExternalLink, 'neutral']
  return <span className={'badge ' + tone}><Icon size={12} />{preset.env}</span>
}

export function Mode({ preset }: { preset: Preset }) {
  const Icon = preset.mode === 'Terminal' ? SquareTerminal :
    preset.mode === 'External Session' ? ExternalLink : MessageSquareText
  return <span className="badge"><Icon size={12} />{preset.mode}</span>
}

export function Dialog({ title, children, close }: {
  title: string; children: ReactNode; close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    const previous = typeof HTMLElement !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement : null
    dialog.showModal()
    return () => {
      dialog.close()
      previous?.focus()
    }
  }, [])
  return <dialog ref={ref} aria-labelledby="modal-title" onCancel={close}
    onClick={event => { if (event.target === ref.current) close() }}>
    <div className="modal-body">
      <div className="between"><h2 id="modal-title">{title}</h2>
        <button tabIndex={0} aria-label="关闭窗口" className="icon" onClick={close}><X /></button>
      </div>
      {children}
    </div>
  </dialog>
}

export function Sessions({ items, open }: { items: readonly Session[]; open: (s: Session) => void }) {
  return <div className="panel rows">
    {items.length === 0 && <p className="empty">没有匹配的会话</p>}
    {items.map(s => <button tabIndex={0} key={s.id} className="session-row" onClick={() => open(s)}>
      <Mark preset={s.preset} />
      <span className="stack"><strong>{s.title}</strong><small>{s.project || '未关联项目（独立）'}</small></span>
      <Mode preset={s.preset} /><Environment preset={s.preset} />
      <small className="time">{s.time}</small>
    </button>)}
  </div>
}

export function Compute({ data }: { data: Snapshot }) {
  return <div className="panel compact">
    {data.compute.map(row => <div key={row.name} className="between">
      <span>{row.name}</span><code className={row.status}>{row.value}</code>
    </div>)}
  </div>
}
