// Shared, dependency-free release policy for Track A updater builds.
// Used by release-check.mjs, generate-latest-json.mjs and Node regression tests.

export const RELEASE_REPO = 'waynewayne893/Libravion'
export const INSTALLER_PLATFORM = 'windows-x86_64'

const STABLE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const PREVIEW = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-preview\.([1-9]\d*)$/
const SHA40 = /^[0-9a-f]{40}$/
const SHA64 = /^[0-9a-f]{64}$/

export function validateChannelVersion(channel, version) {
  if (channel === 'stable') {
    if (STABLE.test(version)) return { ok: true }
    return { ok: false, error: 'Stable 版本必须是无预发布后缀的 X.Y.Z（不含 v 前缀）' }
  }
  if (channel === 'preview') {
    if (PREVIEW.test(version)) return { ok: true }
    return { ok: false, error: 'Preview 版本必须是 X.Y.Z-preview.N（不含 v 前缀，N 为正整数）' }
  }
  return { ok: false, error: `未知更新通道：${channel}` }
}

export function channelForVersion(version) {
  if (STABLE.test(version)) return 'stable'
  if (PREVIEW.test(version)) return 'preview'
  return null
}

export function releaseTag(version) {
  return `v${version}`
}

export function installerFilename(version) {
  return `Libravion_${version}_x64-setup.exe`
}

export function releaseDownloadUrl(version, filename = installerFilename(version)) {
  return `https://github.com/${RELEASE_REPO}/releases/download/${releaseTag(version)}/${filename}`
}

export function isValidSha40(value) {
  return typeof value === 'string' && SHA40.test(value)
}

export function isValidSha64(value) {
  return typeof value === 'string' && SHA64.test(value)
}

export function buildUpdaterManifest({
  version,
  channel,
  commit,
  notes,
  pubDate,
  signature,
  sha256,
  schemaVersion,
  persistenceVersion,
  macBuild,
  url,
}) {
  const versionCheck = validateChannelVersion(channel, version)
  if (!versionCheck.ok) throw new Error(versionCheck.error)
  if (!isValidSha40(commit)) throw new Error('commit 必须是 40 位小写十六进制 SHA')
  if (!isValidSha64(sha256)) throw new Error('sha256 必须是 64 位小写十六进制摘要')
  if (!Number.isSafeInteger(schemaVersion) || schemaVersion <= 0) {
    throw new Error('schemaVersion 必须是正整数')
  }
  if (!Number.isSafeInteger(persistenceVersion) || persistenceVersion <= 0) {
    throw new Error('persistenceVersion 必须是正整数')
  }
  if (typeof notes !== 'string') throw new Error('notes 必须是字符串')
  if (typeof signature !== 'string' || signature.trim().length === 0) {
    throw new Error('更新包签名不能为空')
  }
  const mac = macBuild !== undefined
  if (mac && (!Number.isSafeInteger(macBuild) || macBuild < 1 || macBuild > 9999999999)) {
    throw new Error('无效的 Mac Build')
  }
  const expectedUrl = mac ? releaseDownloadUrl(version, 'Libravion.app.tar.gz') : releaseDownloadUrl(version)
  if (url !== expectedUrl) {
    throw new Error('更新包 URL 必须等于本仓库对应版本 Release 的 NSIS 安装包地址')
  }
  const parsedDate = new Date(pubDate)
  if (Number.isNaN(parsedDate.getTime())) throw new Error('pubDate 不是有效的 RFC 3339 时间')
  return {
    version,
    notes,
    pub_date: parsedDate.toISOString(),
    platforms: {
      [mac ? 'darwin-aarch64' : INSTALLER_PLATFORM]: {
        signature: signature.trim(), url, ...(mac ? { build: macBuild, sha256 } : {}),
      },
    },
    commit,
    channel,
    schemaVersion,
    persistenceVersion,
    sha256,
  }
}

export function parseCargoPackageVersion(cargoToml) {
  const packageBlock = /\[package\]([\s\S]*?)(?:\n\[|$)/.exec(cargoToml)
  if (!packageBlock) return null
  const match = /^\s*version\s*=\s*"([^"]+)"/m.exec(packageBlock[1])
  return match?.[1] ?? null
}

export function parseWorkspaceSchemaVersion(storeSource) {
  const match = /pub\s+const\s+WORKSPACE_SCHEMA_VERSION\s*:\s*u32\s*=\s*(\d+)\s*;/.exec(storeSource)
  return match ? Number(match[1]) : null
}

export function parsePersistenceFormatVersion(updatesSource) {
  const match = /pub\s+const\s+PERSISTENCE_FORMAT_VERSION\s*:\s*u32\s*=\s*(\d+)\s*;/.exec(updatesSource)
  return match ? Number(match[1]) : null
}

export function preflightRelease({ channel, version, cargoVersion, tauri, pubkey, privateKey, local = false }) {
  const errors = []
  const versionCheck = validateChannelVersion(channel, version)
  if (!versionCheck.ok) errors.push(versionCheck.error)
  if (cargoVersion !== version) {
    errors.push(`Cargo.toml 版本 ${cargoVersion ?? '<缺失>'} 与发布版本 ${version} 不一致`)
  }
  if (tauri?.version !== version) {
    errors.push(`tauri.conf.json 版本 ${tauri?.version ?? '<缺失>'} 与发布版本 ${version} 不一致`)
  }
  if (tauri?.bundle?.active !== true || tauri?.bundle?.createUpdaterArtifacts !== true) {
    errors.push('tauri.conf.json 必须启用 bundle.active 和 bundle.createUpdaterArtifacts')
  }
  if (!Array.isArray(tauri?.bundle?.targets) || !tauri.bundle.targets.includes('nsis')) {
    errors.push('tauri.conf.json 必须将 Windows NSIS 设为构建目标')
  }
  const updater = tauri?.plugins?.updater
  if (updater?.requireSignedVersion !== true) {
    errors.push('updater 必须启用 requireSignedVersion')
  }
  if (updater?.windows?.installMode !== 'passive') {
    errors.push('updater Windows installMode 必须为 passive')
  }
  if (updater?.endpoints?.length) {
    errors.push('updater 不应在静态配置中写死通道端点；通道由 GitHub Releases 选择')
  }
  if (!local) {
    if (!privateKey) errors.push('缺少 GitHub Secret：TAURI_SIGNING_PRIVATE_KEY')
    if (!pubkey || pubkey.includes('NOT_CONFIGURED')) {
      errors.push('缺少 GitHub 仓库变量：LIBRAVION_UPDATER_PUBKEY')
    }
  }
  return { ok: errors.length === 0, errors }
}
