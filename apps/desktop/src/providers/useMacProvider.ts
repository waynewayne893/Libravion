import { useEffect } from 'react'
import { invalidateCodexAccount } from '../agentAccountStore'
import { useMacActivation } from '../MacConnection'
import { useMacEnvironment } from '../MacEnvironment'
import { provider } from './driver'
import type { ProviderAccess } from './useProviderAccess'

/** The selector can outlive the account page. A confirmed selection retires
 * old views but never authorizes a connection, login or automatic retry. */
export function useMacProvider(
  access: ProviderAccess, offline: boolean, blocker: string,
  run: (work: () => Promise<void>) => Promise<boolean>,
  connect: () => Promise<void>, reportProblem: (message: string) => void,
) {
  const { adapter, setAdapter, selection, manualConnection } = access
  const mac = adapter?.macHost === true
  const installed = adapter?.macB1Chat === true
  const local = useMacEnvironment(mac, offline)
  const activation = useMacActivation(local, installed, blocker, () => run(async () => {
    manualConnection('allow')
    const ticket = ++selection.current
    const next = await provider.codex.discover()
    if (ticket !== selection.current || next?.macHost !== true || next.macB1Chat !== true ||
        !next.executable || next.blocked !== false) throw new Error('连接设置已变化，请重新检查。')
    setAdapter(next)
    await connect()
  }))

  // A lost approval response can leave a verified adapter in the host.
  // Re-read only its metadata. A new click is required to actually connect.
  useEffect(() => {
    if (!activation.unconfirmed || activation.pending || !mac || offline || installed ||
        !local.report?.enabled || local.report.package !== 'verified') return
    const current = selection.current
    let active = true
    void provider.codex.discover().then(next => {
      if (active && current === selection.current && next?.macHost === true &&
          next.macB1Chat === true && next.blocked === false && next.executable) {
        manualConnection('block')
        setAdapter(next)
      }
    }).catch(() => { /* Manual checks remain available. */ })
    return () => { active = false }
  }, [mac, offline, installed, local.report, activation.pending, activation.unconfirmed])

  function onCliBound() {
    const ticket = ++selection.current
    manualConnection('block')
    invalidateCodexAccount()
    setAdapter({ macHost: true, macB1Chat: false, blocked: true, executable: null, warning: null })
    void provider.codex.discover().then(next => {
      if (ticket === selection.current && next?.macHost === true) setAdapter(next)
    }).catch(() => {
      if (ticket === selection.current) reportProblem('请重新检查连接设置。')
    })
  }
  return { local, activation, onCliBound }
}
