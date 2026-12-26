// Tier 1A disclosure model for the Mac Personal Stable UI.
//
// Work package `WP-S01-UI-01`. This module is a pure, read-only projection of
// the non-live host snapshot produced by the Rust facade
// `native/tier1a_host.rs` (work package `WP-S01-HOST-01`, branch
// `agy/stage01-finalization-prep-001`, `Tier1aHostSnapshot` with
// `#[serde(rename_all = "camelCase")]`). It mirrors that DTO field for field
// and derives its TypeScript type from the same shape table, so the runtime
// field list and the compile-time type cannot drift apart.
//
// Tier 1A is a *non-containment* design: it does not contain the Provider
// process tree and it does not provide OS or VM level isolation. Nothing in
// this module, and nothing in the components built on top of it, may claim
// otherwise. `findForbiddenTier1aClaims` is the shared guard for that rule.
//
// The disclosure entries (SG-01..SG-10, RR-A1..RR-A6, TD-01..TD-06) are
// transcribed from the approved Tier 1A design document
// `PROVIDER-R2-TIER1A-PERSONAL-MVP-DESIGN.md`. They are not restated or
// re-scoped here.

/** Current disclosure version; mirrors `TIER1A_DISCLOSURE_VERSION` in Rust. */
export const TIER1A_DISCLOSURE_VERSION = 'tier1a-non-containment-v1'

/** Admission status codes emitted by the Rust host facade. */
export type Tier1aAdmissionStatusCode = 'disabled_pending_auth_b4' | 'ready_for_step3'

/**
 * Admission status as the UI understands it. `unknown` is used whenever the
 * host reports a value this build does not recognise: the UI shows "cannot
 * confirm" instead of guessing an admission state.
 */
export type Tier1aAdmissionStatus = Tier1aAdmissionStatusCode | 'unknown'

export const TIER1A_ADMISSION_DISABLED_PENDING_AUTH_B4 = 'disabled_pending_auth_b4'
export const TIER1A_ADMISSION_READY_FOR_STEP3 = 'ready_for_step3'

/** Lease states of the Tier 1A lease state machine (SG-06). */
export const TIER1A_LEASE_STARTING = 'STARTING'
export const TIER1A_LEASE_HELD = 'HELD'
export const TIER1A_LEASE_QUARANTINED = 'QUARANTINED'
export const TIER1A_LEASE_PGRP_QUIESCED_RESIDUALS_UNKNOWN = 'TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN'
export const TIER1A_LEASE_KNOWN_RESIDUAL_DETECTED = 'TIER1A_KNOWN_RESIDUAL_DETECTED'
export const TIER1A_LEASE_RECOVERED_BY_VERIFIED_REBOOT = 'RECOVERED_BY_VERIFIED_REBOOT'

/** Verdict marker written when the host was lost uncleanly (SG-06). */
export const TIER1A_VERDICT_HOST_LOST = 'HOST_LOST'

/**
 * The snapshot contract. Field names and types mirror the serde output of the
 * Rust `Tier1aHostSnapshot` DTO exactly; the TypeScript type is derived from
 * this table, so adding, renaming or retyping a field here is a compile error
 * for every consumer.
 */
export const TIER1A_HOST_SNAPSHOT_SHAPE = {
  admissionStatus: 'str',
  liveLaunchAllowed: 'bool',
  disclosureVersion: 'str',
  disclosureAccepted: 'bool',
  boundProjectId: 'num?',
  boundVolumeUuid: 'str?',
  boundInode: 'num?',
  latestLease: 'str?',
  latestVerdict: 'str?',
  rebootRecoveryRequired: 'bool',
  knownResidualBlocked: 'bool',
} as const

type SnapshotValue<Token> = Token extends 'bool'
  ? boolean
  : Token extends 'num?'
    ? number | null
    : Token extends 'str?'
      ? string | null
      : Token extends 'str'
        ? string
        : never

export type Tier1aHostSnapshot = {
  [K in keyof typeof TIER1A_HOST_SNAPSHOT_SHAPE]: SnapshotValue<
    (typeof TIER1A_HOST_SNAPSHOT_SHAPE)[K]
  >
}

/** Field names of the host snapshot, in contract order. */
export const TIER1A_HOST_SNAPSHOT_FIELDS = Object.keys(
  TIER1A_HOST_SNAPSHOT_SHAPE,
) as (keyof typeof TIER1A_HOST_SNAPSHOT_SHAPE)[]

export type Tier1aDisclosureItem = {
  id: string
  title: string
  detail: string
}

/** Class A - mandatory pre-admission safeguards (SG-01..SG-10), non-waivable. */
export const TIER1A_MANDATORY_SAFEGUARDS: readonly Tier1aDisclosureItem[] = [
  {
    id: 'SG-01',
    title: '官方包策略-3 信任固定',
    detail:
      '启动前校验固定版本官方包的策略-3 信任固定（卷标识、属主与权限、非符号链接、SHA-256 摘要）。校验不通过即拒绝启动。',
  },
  {
    id: 'SG-02',
    title: '严格域隔离 tier1a-v1/',
    detail:
      'Tier 1A 使用独立的 tier1a-v1/ 域（codex-home/ 与 lease.sqlite3），与冻结的 chat-only/ 及 ~/.codex 互不重叠，路径解析到符号链接或落入上述区域时直接拒绝。',
  },
  {
    id: 'SG-03',
    title: '最小化 config.toml 锁定',
    detail:
      '只开启 shell_tool 与需审批策略，关闭 hooks、code_mode、multi_agent、插件、浏览器与外部记忆导入等能力；每次启动前复算配置摘要，配置漂移即拒绝启动。',
  },
  {
    id: 'SG-04',
    title: '最小化启动环境白名单',
    detail:
      '仅传递 CODEX_HOME、TMPDIR、LANG、LC_ALL、PATH；禁止继承 API Key、代理覆盖与 Desktop 令牌，发现即拒绝启动。',
  },
  {
    id: 'SG-05',
    title: '加固宿主生命周期',
    detail:
      '以 setsid 会话首进程、管道屏障、kqueue 进程事件与身份校验的方式监管子进程组；必须显式执行 close_and_observe()，异常时立即进入隔离租约。',
  },
  {
    id: 'SG-06',
    title: '诚实 Stop 与租约状态机',
    detail:
      '停止结论写入 tier1a-v1/lease.sqlite3，并区分“进程组静默但残留未知”与“检测到已知残留”；异常重开按 HOST_LOST 处理，在已验证重启前阻止新会话。',
  },
  {
    id: 'SG-07',
    title: '逐动作审批与工作区强制',
    detail:
      '复用工程作业的审批绑定：SHA-256 摘要、默认拒绝、超时拒绝、单一待审批槽位，并对工作区根做规范化校验。',
  },
  {
    id: 'SG-08',
    title: '首次运行非遏制披露与版本化风险接受',
    detail:
      '本弹窗的接受结果按披露版本与 pin 摘要写入 risk_acceptance；披露版本或 pin 变化时必须重新接受，缺失或不匹配即拒绝启动。',
  },
  {
    id: 'SG-09',
    title: '发布构建与门禁卫生',
    detail:
      '诊断探针一律置于编译期开关之外，发布构建的禁用标记扫描必须为 0，且保持 Official 辅助能力关闭。',
  },
  {
    id: 'SG-10',
    title: '真实 codex 0.179.0 最小生命周期实证',
    detail:
      '该前提目前尚未执行：AUTH-B4-T1A 仍为 HOLD，未获单独批准前不会进行真实 Provider 实验。',
  },
]

/** Class B - residual risks eligible for explicit acceptance (RR-A1..RR-A6). */
export const TIER1A_RESIDUAL_RISKS: readonly Tier1aDisclosureItem[] = [
  {
    id: 'RR-A1',
    title: '进程逃逸与脱离的子进程',
    detail:
      '子进程调用 setsid() 或双重 fork 后可脱离进程组终止范围，可能在根进程退出后继续存活。Tier 1A 不宣称已清理这些进程。',
  },
  {
    id: 'RR-A2',
    title: '同 UID 的 Keychain 与安全审计会话',
    detail:
      '固定版本链接 Security.framework 并使用 keyring 凭据存储，安全审计标识在 setsid() 后依然保留。Libravion 主机本身不读取 Keychain，但 Codex 进程内与其同 UID 子进程共享该审计会话。',
  },
  {
    id: 'RR-A3',
    title: '实时窗口的网络出口与订阅额度消耗',
    detail:
      '运行中的 Provider 进程与已批准的命令可以访问网络，并在实时会话中消耗订阅额度。没有自动的 API Key 回退路径。',
  },
  {
    id: 'RR-A4',
    title: 'Tier 1A 专属 codex-home 的元数据写入',
    detail:
      'Provider 会在自己的 CODEX_HOME 内写入锁、缓存、日志与数据库状态。该目录与 chat-only/ 及 ~/.codex 相互独立，配置摘要在每次启动前复算。',
  },
  {
    id: 'RR-A5',
    title: '宿主崩溃后的孤儿进程',
    detail:
      'macOS 没有 PDEATHSIG 机制。若 Libravion 自身被强制结束，仍在运行的子进程可能存活到人工结束或重启为止；下次打开会按 HOST_LOST 处理并阻止新会话。',
  },
  {
    id: 'RR-A6',
    title: '同 UID 的文件系统可达性',
    detail:
      '已批准的 shell 命令以用户身份运行，对该用户自身文件具备读写权限。审批卡会展示命令、规范化的工作目录与 SHA-256 摘要，超时按拒绝处理。',
  },
]

/** Class C - deferred enhancements and technical debt (TD-01..TD-06). */
export const TIER1A_DEFERRED_DEBT: readonly Tier1aDisclosureItem[] = [
  {
    id: 'TD-01',
    title: 'Tier 1B 控制面与执行面拆分',
    detail: '内置工具抑制、工具调用路由与 ZeroFork 兼容性在真实固定版本上尚未测量，不作为 Stage 01 的前提。',
  },
  {
    id: 'TD-02',
    title: 'Tier 2 MicroVM 与宿主鉴权代理',
    detail: '强隔离路线属于 Stage 02 及以后的独立轨道，不在本次范围。',
  },
  {
    id: 'TD-03',
    title: 'Provider 功能 schema 一致性校验器',
    detail: '版本升级时自动比对锁定配置项与固定版本功能表，防止配置项静默漂移。',
  },
  {
    id: 'TD-04',
    title: '未申报 bundle 二进制的清单治理',
    detail: '官方包内存在未写入清单的二进制文件，当前以关闭相关能力加摘要固定作为缓解手段。',
  },
  {
    id: 'TD-05',
    title: 'Windows 原生验证与隔离脚本竞态收口',
    detail: '属于独立的 Windows 发布轨道，不影响本次 macOS 个人版设计。',
  },
  {
    id: 'TD-06',
    title: '实时残留进程检查器界面',
    detail: '更详细的残留进程清单界面属于后续体验优化，本次只呈现诚实的停止结论。',
  },
]

/**
 * Forbidden containment claims.
 *
 * The fragments are stored split on purpose: the literal phrases must not
 * appear contiguously anywhere in the source tree, otherwise a repository wide
 * scan for them would match this guard itself.
 */
const FORBIDDEN_TIER1A_CLAIM_FRAGMENTS: readonly (readonly string[])[] = [
  ['完', '全隔离'],
  ['完', '全遏制'],
  ['已', '遏制'],
  ['完成', '遏制'],
  ['进', '程树', '已', '确认'],
  ['tree', 'Confirmed'],
  ['tree', '_confirmed'],
  ['fully', 'isolated'],
  ['fully', 'contained'],
  ['process tree', 'confirmed'],
]

/**
 * Returns every forbidden containment claim found in `text`.
 *
 * An empty array means the text is safe to display. This guards the rule that
 * Tier 1A never claims the Provider process tree was contained, isolated or
 * confirmed gone.
 */
export function findForbiddenTier1aClaims(text: string): string[] {
  const hits: string[] = []
  for (const fragments of FORBIDDEN_TIER1A_CLAIM_FRAGMENTS) {
    const phrase = fragments.join('')
    if (text.includes(phrase)) hits.push(phrase)
  }
  return hits
}

/** The non-containment statement shown at the top of the disclosure. */
export const TIER1A_NON_CONTAINMENT_STATEMENT =
  'Tier 1A 采用非遏制（non-containment）设计：它不提供进程级遏制，也不提供操作系统或虚拟机级隔离。' +
  '以下残余风险在获批的实时会话中真实存在，Tier 1A 不会声称它们已被消除。'

export type Tier1aStatusTone = 'info' | 'warning' | 'danger' | 'success'

export type Tier1aStatusLine = {
  label: string
  value: string
  tone: Tier1aStatusTone
}

export type Tier1aStatusView = {
  tone: Tier1aStatusTone
  headline: string
  detail: string
  lines: Tier1aStatusLine[]
  guidance: string[]
}

export type Tier1aLeaseSummary = {
  lease: string | null
  title: string
  detail: string
  tone: Tier1aStatusTone
}

export type Tier1aDisclosureAcceptance = {
  disclosureVersion: string
  acceptedBy: string
  acceptedAt: string
}

/** Normalises the host admission status; unknown values are never guessed. */
export function tier1aAdmissionStatus(
  snapshot: Tier1aHostSnapshot | null | undefined,
): Tier1aAdmissionStatus {
  const raw = snapshot?.admissionStatus
  if (raw === TIER1A_ADMISSION_DISABLED_PENDING_AUTH_B4) {
    return TIER1A_ADMISSION_DISABLED_PENDING_AUTH_B4
  }
  if (raw === TIER1A_ADMISSION_READY_FOR_STEP3) return TIER1A_ADMISSION_READY_FOR_STEP3
  return 'unknown'
}

/**
 * True when the user still has to accept the current disclosure. Re-prompting
 * is required whenever the disclosure version changes or the recorded
 * acceptance is missing (SG-08).
 */
export function needsTier1aDisclosure(
  snapshot: Tier1aHostSnapshot | null | undefined,
): boolean {
  if (!snapshot) return true
  if (snapshot.disclosureVersion !== TIER1A_DISCLOSURE_VERSION) return true
  return !snapshot.disclosureAccepted
}

/** Builds the acceptance payload handed to the host for SG-08 bookkeeping. */
export function buildTier1aDisclosureAcceptance(
  snapshot: Tier1aHostSnapshot | null | undefined,
  acceptedBy: string,
  acceptedAt: string,
): Tier1aDisclosureAcceptance {
  const who = acceptedBy.trim()
  if (!who) throw new Error('披露接受必须记录接受人')
  const version = snapshot?.disclosureVersion ?? TIER1A_DISCLOSURE_VERSION
  return { disclosureVersion: version, acceptedBy: who, acceptedAt }
}

/** Describes a Tier 1A lease state without ever overstating the outcome. */
export function describeTier1aLease(lease: string | null | undefined): Tier1aLeaseSummary {
  switch (lease) {
    case TIER1A_LEASE_QUARANTINED:
      return {
        lease: TIER1A_LEASE_QUARANTINED,
        title: '租约已隔离（QUARANTINED）',
        detail: '宿主在异常重开时按 HOST_LOST 处理并隔离了租约，新会话在已验证重启之前会被阻止。',
        tone: 'warning',
      }
    case TIER1A_LEASE_KNOWN_RESIDUAL_DETECTED:
      return {
        lease: TIER1A_LEASE_KNOWN_RESIDUAL_DETECTED,
        title: '检测到已知残留（TIER1A_KNOWN_RESIDUAL_DETECTED）',
        detail: '停止结论为确实存在残留进程，Tier 1A 不会把这次停止描述为清理完成。',
        tone: 'danger',
      }
    case TIER1A_LEASE_PGRP_QUIESCED_RESIDUALS_UNKNOWN:
      return {
        lease: TIER1A_LEASE_PGRP_QUIESCED_RESIDUALS_UNKNOWN,
        title: '进程组静默，残留状态未知（TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN）',
        detail: '宿主未确认是否仍有残留进程，该结论按“残留未知”如实呈现。',
        tone: 'warning',
      }
    case TIER1A_LEASE_RECOVERED_BY_VERIFIED_REBOOT:
      return {
        lease: TIER1A_LEASE_RECOVERED_BY_VERIFIED_REBOOT,
        title: '已通过已验证重启恢复（RECOVERED_BY_VERIFIED_REBOOT）',
        detail: '重启会话标识校验通过，租约恢复为可用。',
        tone: 'success',
      }
    case TIER1A_LEASE_HELD:
      return {
        lease: TIER1A_LEASE_HELD,
        title: '租约持有中（HELD）',
        detail: '当前存在一个活动的 Tier 1A 租约。',
        tone: 'info',
      }
    case TIER1A_LEASE_STARTING:
      return {
        lease: TIER1A_LEASE_STARTING,
        title: '租约启动中（STARTING）',
        detail: '宿主正在准备本次 Tier 1A 租约。',
        tone: 'info',
      }
    default:
      return {
        lease: lease ?? null,
        title: '无法确认租约结论',
        detail: '宿主没有返回可识别的租约状态，无法确认上一次会话的停止结论。',
        tone: 'warning',
      }
  }
}

/**
 * Builds the status banner view model from the host snapshot.
 *
 * A missing snapshot yields an explicit "cannot confirm" state instead of an
 * invented admission or running state.
 */
export function buildTier1aStatusView(
  snapshot: Tier1aHostSnapshot | null | undefined,
): Tier1aStatusView {
  if (!snapshot) {
    return {
      tone: 'warning',
      headline: '无法确认 Tier 1A 宿主状态',
      detail: '尚未读取到宿主快照，准入状态、停止结论与披露接受情况都无法确认。',
      lines: [],
      guidance: ['宿主快照可用后再查看本横幅。'],
    }
  }

  const admission = tier1aAdmissionStatus(snapshot)
  const lease = describeTier1aLease(snapshot.latestLease)
  const lines: Tier1aStatusLine[] = []

  if (admission === TIER1A_ADMISSION_DISABLED_PENDING_AUTH_B4) {
    lines.push({
      label: '实时准入',
      value: '未开放（disabled_pending_auth_b4 / DisabledPendingAuthB4）',
      tone: 'warning',
    })
  } else if (admission === TIER1A_ADMISSION_READY_FOR_STEP3) {
    lines.push({
      label: '实时准入',
      value: '宿主报告 ready_for_step3',
      tone: 'info',
    })
  } else {
    lines.push({
      label: '实时准入',
      value: '无法确认（宿主返回了本版本不认识的准入状态）',
      tone: 'warning',
    })
  }

  lines.push({
    label: '实时启动',
    value: snapshot.liveLaunchAllowed
      ? '宿主快照报告 liveLaunchAllowed=true；在 AUTH-B4-T1A 获批并单独签署之前，产品不会启动真实 Provider。'
      : '本版本不会启动真实 Provider。',
    tone: snapshot.liveLaunchAllowed ? 'warning' : 'info',
  })

  const disclosureCurrent = snapshot.disclosureVersion === TIER1A_DISCLOSURE_VERSION
  lines.push({
    label: '披露接受',
    value: disclosureCurrent && snapshot.disclosureAccepted
      ? `已接受（${snapshot.disclosureVersion}）`
      : `待接受（当前披露版本 ${TIER1A_DISCLOSURE_VERSION}）`,
    tone: disclosureCurrent && snapshot.disclosureAccepted ? 'success' : 'warning',
  })

  lines.push({
    label: '停止结论',
    value: lease.title,
    tone: lease.tone,
  })

  const guidance: string[] = []
  if (snapshot.knownResidualBlocked) {
    guidance.push(
      '已检测到已知残留，后续启动会被阻止，直到完成一次已验证重启恢复（确认 kern.bootsessionuuid 已变化）。',
    )
  }
  if (snapshot.rebootRecoveryRequired) {
    guidance.push(
      '需要已验证重启恢复：宿主在异常退出后按 HOST_LOST 处理租约，须确认 kern.bootsessionuuid 已变化后才会解除阻止。',
    )
  }
  if (snapshot.boundProjectId === null || snapshot.boundVolumeUuid === null) {
    guidance.push('当前没有已绑定的项目目录身份（boundProjectId / boundVolumeUuid 均为空）。')
  }

  let tone: Tier1aStatusTone = 'info'
  if (snapshot.knownResidualBlocked) tone = 'danger'
  else if (snapshot.rebootRecoveryRequired) tone = 'warning'
  else if (admission === TIER1A_ADMISSION_DISABLED_PENDING_AUTH_B4) tone = 'warning'
  else if (admission === 'unknown') tone = 'warning'
  else if (lease.tone === 'success') tone = 'success'

  const headline =
    admission === TIER1A_ADMISSION_DISABLED_PENDING_AUTH_B4
      ? '实时准入未开放'
      : admission === 'unknown'
        ? '实时准入状态无法确认'
        : '实时准入状态已读取'

  const detail =
    admission === TIER1A_ADMISSION_DISABLED_PENDING_AUTH_B4
      ? 'Tier 1A 正式准入须等待 AUTH-B4-T1A 通过并获得单独批准；当前产品准入恒为 DisabledPendingAuthB4，本版本不会启动真实 Provider。'
      : admission === 'unknown'
        ? '宿主返回了本版本不认识的准入状态，这里不作推断。'
        : lease.detail

  return { tone, headline, detail, lines, guidance }
}
