import { isTauri } from '@tauri-apps/api/core'
import { GOOGLE_IDENTITY_FAILURE_COPY, type GoogleIdentityControls } from './googleIdentity'

// Preview Agents still require the Windows process host. Primary Google
// identity has a separate platform adapter and never grants an Agent session.
export function unsupportedNativeHost() {
  return (isTauri() || globalThis.location?.hostname === 'tauri.localhost') &&
    !/^Win/.test(globalThis.navigator?.platform ?? '')
}

// Both entry points use Desktop's single identity hook and its operation lock.
// No provider session, billing state or credential enters this component.
export function GoogleAccount({ controls, disabled = false }: {
  controls?: GoogleIdentityControls | undefined
  disabled?: boolean
}) {
  const identity = controls?.view
  const locked = disabled || controls?.busy
  return (
    <>
      <strong>Libravion 主账户（Google）</strong>
      {identity?.status === 'signed_in' ? (
        <>{identity.name && <span className="alpha2-dock-profile-name">{identity.name}</span>}
          <span className="alpha2-dock-profile-email">{identity.email}</span>
          <button tabIndex={0} type="button" className="control-link" disabled={locked}
            onClick={() => { if (!locked) controls?.clear() }}>退出 Libravion 账号</button></>
      ) : identity?.status === 'waiting' ? (
        <><small>请在系统浏览器中完成登录。</small>
          <button tabIndex={0} type="button" className="control-link" disabled={locked}
            onClick={() => { if (!locked) controls?.clear() }}>取消登录</button></>
      ) : unsupportedNativeHost() && controls?.macHost !== true ? (
        <small>此版本在当前系统上不支持 Google 登录。</small>
      ) : identity?.status === 'ready' || identity?.status === 'failed' ? (
        <>{identity.status === 'failed' && <small role="status">
            {GOOGLE_IDENTITY_FAILURE_COPY[identity.reason] ?? '未能确认 Google 身份，请重试。'}
          </small>}
          <button tabIndex={0} type="button" className="control-link" disabled={locked}
            onClick={() => { if (!locked) controls?.start() }}>使用 Google 登录</button></>
      ) : (
        <small>{identity?.status === 'offline' ? '离线验收模式已禁用登录。'
          : controls && !identity ? '主账号状态未知。' : 'Google 登录尚未配置'}</small>
      )}
      <small>主账户仅用于识别身份，与各 Agent 授权相互独立，不同步会话。</small>
      {controls && !identity && controls.note && controls.retryStatus &&
        <button tabIndex={0} type="button" className="control-link" disabled={locked}
          onClick={controls.retryStatus}>重新读取 Google 登录状态</button>}
      {controls?.note && <small role="status">{controls.note}</small>}
    </>
  )
}
