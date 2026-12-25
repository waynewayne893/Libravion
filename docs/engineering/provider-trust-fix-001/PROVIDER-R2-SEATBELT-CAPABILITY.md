# PROVIDER-R2-SEATBELT-CAPABILITY.md

**任务**：`LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · Phase B-3 设计 R2 · **WP3**
**主题**：Apple Seatbelt 的能力核验 —— 能否用于阻断「新建会话」型进程逃逸
**执行者**：MiniMax Code · M3.1 Flash
**性质**：**只读研究 + 一次本机离线经验测量**。未启动 Provider、未触碰凭据、未写任何账本、未执行 B-3 实验。
**证据分级**：**`[F]` 已验证事实**（Apple 官方文档原文 / 本机实测输出）/ **`[H]` 假设** / **`[U]` 未确立**。

---

## 0. 一句话结论

> **Seatbelt 不能用来阻断「新建会话」型逃逸。** 这一点不再依赖推断：
> 一是 Apple 自己的手册页声明相关接口**已废弃**、沙箱是**自愿**的、**仅在获取 OS 资源时**强制；
> 二是本机**实测**表明，在 `(deny default)` 策略乃至**官方 0.179.0 自身的基策略形态**下，
> \`setsid()\` **仍然成功**。

---

## 1. 方法与取证失败记录（必须如实记录）

### 1.1 尝试过、但**未能取得**的 Apple 在线文档

| 尝试 | 结果 |
|---|---|
| \`developer.apple.com/library/archive/documentation/Security/Conceptual/SeatbeltSandbox/Introduction.html\` | 返回 Apple 的**页面未找到**模板 |
| 同目录 \`SandboxOperations.html\`、\`SandboxProfileLanguage.html\` | 同上 |
| \`developer.apple.com/documentation/security/app-sandbox-design-guide\` | 返回 JS 外壳，无可提取正文 |
| Wayback（\`web.archive.org/web/2020id_/…SandboxOperations.html\`） | **404** |
| Wayback CDX 列举接口 | **"Internet Archive services are temporarily offline"** |

**后果 `[U]`**：**Apple 的沙箱操作（operation）权威清单本轮未能取得**。
因此「Seatbelt 是否把会话创建建模为受控操作」这一**文档层面**的问题，
在本轮属于**缺少证据**，而**不是**已被证否。

### 1.2 实际取得的权威来源：Apple 随 macOS 分发的手册页

这些页面由 Apple 随系统分发（\`/usr/share/man/man1/sandbox-exec.1\` 等），属**权威且离线可复核**：

| 手册页 | 原文摘录 | 分级 |
|---|---|---|
| \`sandbox-exec(1)\` | "The sandbox-exec command is **DEPRECATED**. Developers who wish to sandbox an app should instead adopt the App Sandbox feature described in the App Sandbox Design Guide." | \`[F]\` |
| \`sandbox_init(3)\` | "The sandbox_init() and sandbox_free_error() functions are **DEPRECATED**." | \`[F]\` |
| \`sandbox(7)\` | "The sandbox facility allows applications to **voluntarily** restrict their access to operating system resources. This safety mechanism is intended to limit potential damage in the event that a vulnerability is exploited. **It is not a replacement for other operating system access controls.**" | \`[F]\` |
| \`sandbox(7)\` | "**New processes inherit the sandbox of their parent.**" | \`[F]\` |
| \`sandbox(7)\` | "Restrictions are generally enforced **upon acquisition of operating system resources only**. For example, if file system writes are restricted, an application will not be able to open(2) a file for writing. However, if the application already has a file descriptor opened for writing, it may use that file descriptor regardless of restrictions." | \`[F]\` |

> \`sandbox(7)\` 的最后一句同时解释了 Libravion 观测面的一个盲点：
> **已打开的 fd 在限制生效后仍可使用** —— 这正是「管道证据被绕过」的一般化表述。

---

## 2. 本机离线经验测量（可复现）

### 2.1 探针

一个最小程序：\`fork()\` 后在子进程调用 \`setsid()\`，成功则打印 \`SETSID_ALLOWED\` 并 \`_exit(0)\`，
失败则打印 \`SETSID_BLOCKED errno=…\` 并 \`_exit(3)\`。父进程打印子进程退出码。

> 用 \`fork()\` 是必要的：\`setsid()\` 在调用者已是进程组组长时返回 \`EPERM\`，
> 因此必须在一个**非**组长子进程中测量。

### 2.2 三组配置的结果（实测输出）

| 配置 | 输出 | 结论 |
|---|---|---|
| **对照**：无沙箱 | \`SETSID_ALLOWED\` / \`child_exit=0\` | 基线：宿主上 \`setsid()\` 可用 |
| **deny-default** 策略：\`(version 1)(deny default)(allow process-exec*)(allow process-fork)(allow sysctl-read)(allow file-read*)(allow signal (target same-sandbox))\` | \`SETSID_ALLOWED\` / \`child_exit=0\` | **沙箱未阻断会话创建** |
| **官方 0.179.0 基策略形态**：\`(version 1)(deny default)(allow process-exec)(allow process-fork)(allow signal (target same-sandbox))(allow process-info* (target same-sandbox))(allow sysctl-read)(allow file-read*)\` | \`SETSID_ALLOWED\` / \`child_exit=0\` | **官方自身的策略形态也不阻断会话创建** |

（第三组的形态取自官方 \`codex-rs/sandboxing/src/seatbelt_base_policy.sbpl\` 的前 12 行；
官方源文件不复制进本仓库，只引用路径与行号。）

### 2.3 测量结论

> \`[F]\`（实测）：**在 macOS 上，Seatbelt 策略不阻止进程调用 \`setsid()\` 创建新会话。**
> 因此「用 Seatbelt 拒绝会话逃逸」这一族方案，**在当前平台上不可用**。

---

## 3. 精确分级：已验证 / 已实测 / 未确立

| 命题 | 状态 | 依据 |
|---|---|---|
| \`sandbox-exec\` 与 \`sandbox_init\` **已废弃** | \`[F]\` | Apple 手册页原文 |
| 沙箱是**自愿**的限制，且**不是**其它 OS 访问控制的替代 | \`[F]\` | \`sandbox(7)\` 原文 |
| **子进程继承父进程的沙箱** | \`[F]\` | \`sandbox(7)\` 原文 |
| 限制**仅在获取 OS 资源时**强制；已打开的 fd 仍可用 | \`[F]\` | \`sandbox(7)\` 原文 |
| Seatbelt **不阻断** \`setsid()\` | \`[F]\`（实测） | §2.2 三组配置 |
| Seatbelt 的**操作清单**中**不存在**会话创建类操作 | \`[U]\` **未确立** | 本轮未能打开 Apple 的操作清单（§1.1）。**缺证据 ≠ 已证否** |
| 「Seatbelt 原理上不可能阻断会话创建」 | \`[U]\` **未确立** | 同上；Apple 未公开该断言，本轮亦未取得 |
| 因此「用 Seatbelt 阻断逃逸」**不可用** | \`[F]\`（由实测 + 废弃 + 自愿性共同推出） | 结论**不依赖**上一行的未确立命题 |

### 3.1 对上一轮结论的更正

上一轮文档把「Seatbelt **不能**拒绝 \`setsid\`」标为 \`[H]\`（假设）。
本轮把它**升级为实测事实**：该断言在 macOS 上成立，**理由**由「操作集合不含会话创建」这一
未核实的推断，改为「**实测不阻断**」。
同时，上一轮的更强表述「Seatbelt 因此**不可能**阻断」**仍不成立**：
Apple 的权威操作清单本轮未能取得，该更强命题标记为 \`[U]\`（未确立），**不作为结论使用**。

---

## 4. 对隔离架构比较的影响

| 候选 | 上一轮结论 | 本轮修订后 |
|---|---|---|
| C · 系统调用级拒绝（macOS） | 「不可行」（基于 \`[H]\`） | **「不可用」**：接口**已废弃**（\`[F]\`）、机制**自愿**（\`[F]\`）、且**实测不阻断** \`setsid\`（\`[F]\`）。结论强度提升，且**不依赖**未确立命题 |
| C 的替代：Apple **App Sandbox** | 未评估 | **未评估**：App Sandbox 是面向**已签名并分发的 App** 的能力，其适用于「由用户安装的桌面应用」，与 Libravion「以固定官方二进制为子进程」的模型**不同构**；是否可用**未确立**，需单独研究 |
| C 的替代：macOS **Endpoint Security / 第三方防护工具** | 未评估 | **未评估**：需系统级扩展授权（\`es\` 客户端需特权与用户批准），且不属于「无需改动生产代码」的可行路径 |

---

## 5. 未决问题

| # | 问题 | 归属 |
|---|---|---|
| S-1 | Apple 的沙箱**操作权威清单**（用于把 §3 的 \`[U]\` 变成 \`[F]\`） | 需在 archive.org 恢复后取得，或以 Apple 官方渠道取得 |
| S-2 | App Sandbox 是否、以及如何适用于「固定官方二进制作为子进程」的模型 | 独立研究 |
| S-3 | 是否有其它 macOS 机制能对**特定进程**禁用 \`setsid\`（如第三方 ES 客户端） | 需特权与独立授权 |
| S-4 | 上述任一机制即便可用，是否能满足 H-1..H-4 | 仍为「否」（H-2 的瞬时性约束不因机制改变） |

---

## 6. 复现命令

\`\`\`text
# 权威手册页（本机随系统分发）
man sandbox-exec | col -b | head -20
man sandbox_init | col -b | head -20
man sandbox 7 | col -b | head -30

# 经验测量（一次性、可丢弃、离线）
clang -O0 -o probe probe.c
sandbox-exec -p '(version 1)(deny default)(allow process-exec*)(allow process-fork)(allow sysctl-read)(allow file-read*)(allow signal (target same-sandbox))' ./probe
\`\`\`

说明：本文件不发布探针源码到仓库（与第三方源码同样的边界）；探针与原始输出保留在本机受限证据目录。