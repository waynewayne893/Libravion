# D07 · 验收条件与阻碍登记（Acceptance & Blocker Register）

> 任务：`LIBRAVION-ENG-E0-002` · Attempt 2 · 执行者：DeepSeek Harness（DSH）
> 状态：**DSH Attempt 2 重建稿**（MiniMax Attempt 1 对应文件未恢复）
> 输入基线：`c204d52f457cfc73dd2395f5c820ae81cd96f84c`（`main`）
> 生成日期：2026-12-13
> DB-02：`execution=succeeded`（登记候选）· `review=pending` · `acceptance=pending`

## 1. 验收阶段

| 阶段 | 目标 | 通过条件 | 当前状态 |
| --- | --- | --- | --- |
| G0 · 设计输入 | 设计包可追溯 | D01 PASS（哈希/Manifest/页数） | **已满足**（输入核验） |
| G1 · 工程契约 | 契约与 Token 冻结 | WP-01/03 通过独立复核 | `PENDING` |
| G2 · UI 实现 | P0 页面与组件 | 组件/页面/双态/未知态验收通过 | `PENDING` |
| G3 · 集成 | 固定候选可构建 | 构建 + 场景回归 + 安全测试 | `PENDING` |
| G4 · 验收 | 独立复核 + Human 验收 | review pass + acceptance accepted | `PENDING` |

## 2. 验收条件（AC）

| ID | 条件 | 证据 | 复核方 |
| --- | --- | --- | --- |
| AC-01 | 设计包哈希/Manifest/页数/画板与索引一致 | D01 结果 + 复核记录 | 独立复核 |
| AC-02 | Tokens 单一事实源：深/浅主题、无硬编码品牌色、漂移检查通过 | 生成产物 + CI/静态检查 | 独立复核 |
| AC-03 | 三阶验证分离：`Agent Reported` 非绿、不自动 `Completed` | 场景 MS-03/05/06/07 | 独立复核 |
| AC-04 | 9 态任务齐备且未知回退 `Unknown` | 状态枚举 + 场景 | 独立复核 |
| AC-05 | 单项目协调者 `1/1`，交接需 Human 确认 + 事件审计 | 场景 MS-10 | 独立复核 |
| AC-06 | 未知额度/能力诚实呈现（虚线、`UNKNOWN`、`MOCK DATA`） | 场景 MS-08/12/17 | 独立复核 |
| AC-07 | 终止语义三分：关闭标签/停止本地/取消云端 | 场景 MS-09 | 独立复核 |
| AC-08 | 双态切换保活：标签、草稿、PTY 句柄不丢 | 场景 MS-13 | 独立复核 |
| AC-09 | `1366×768` 与 `150% DPI` 无横向溢出/中文截断 | 视觉回归截图 | 独立复核 + Human |
| AC-10 | 凭据/日志/导出脱敏，无明文 token | 场景 MS-15 + 安全测试 | 独立复核 |
| AC-11 | 契约 fail-closed：未知字段/版本漂移拒绝 | 场景 MS-16 | 独立复核 |
| AC-12 | 无 macOS 三色点；Windows `─ □ ×`；几何图标；动态边带事件 ID | 视觉走查 + 场景 | 独立复核 |
| AC-13 | 默认 Workspace；免项目/免 GitHub 可开会话；项目默认 `Metadata-only` | 场景 MS-01/14 | 独立复核 |
| AC-14 | 单标签单 Agent；发送区无 per-message Agent 选择器 | 组件 + 场景 | 独立复核 |
| AC-15 | 模型切换按能力锁定/开放并显式说明 | 组件 + 场景 | 独立复核 |
| AC-16 | 固定候选可构建、类型检查 0 error、约定测试通过 | 构建日志 + 证据 JSON | 独立复核 |
| AC-17 | 13 项工程自检清单逐项勾选（见 §3） | 自检记录 | 独立复核 |

## 3. 工程 Agent 自检清单（13 项，源自 Unified Spec §11.3）

- [ ] 1. Logo 直接复用 v1.0 矢量（无渐变/无外发光/未拉伸）。
- [ ] 2. `1920×1080` 与 `1366×768`（含 150% DPI）无横向溢出或中文截断。
- [ ] 3. 首次启动进入 `Workspace`，免项目/免 GitHub 可发起会话。
- [ ] 4. 每标签仅 1 Agent，发送区无 per-message Agent 切换。
- [ ] 5. 云端/远端 Terminal 显式非本地（`CLI ≠ Local`），无 macOS 三色点。
- [ ] 6. 模型切换严格按协议能力，锁定有原因。
- [ ] 7. 三种终止动作区分，运行中给确认。
- [ ] 8. `Ctrl+Shift+M` 切换后标签/PTY 存活且同源。
- [ ] 9. `Agent Reported: PASS` 全页面非绿，不自动 `Completed`。
- [ ] 10. `Codex → Antigravity` 交接需 Human 确认、`1/1` 互斥、审计落库。
- [ ] 11. 未验证环境/额度统一虚线 `Unknown/Unavailable`，持久 `MOCK DATA`。
- [ ] 12. 添加 GitHub 默认 `Metadata-only`，本地根目录默认 `D:\Libravion`。
- [ ] 13. 日志/外发/导出凭据均 `[REDACTED]`，回执附证据并区分已实现与 Mock。

## 4. 阻碍与风险登记

| ID | 类别 | 阻碍/风险 | 状态 | 处置/退出条件 |
| --- | --- | --- | --- | --- |
| BL-01 | 恢复 | MiniMax Attempt 1 的 9 份原始文档在本机缺失 | **OPEN** | 见接管回执；如云端可导出则补录，否则以 DSH Attempt 2 重建并标注 |
| BL-02 | 设计 | 无 `.fig/.sketch` 源文件；视觉细节依赖 Spec/画板/原型 | OPEN | 三轮走查 + Human 目视；必要时补充设计资产 |
| BL-03 | 许可 | 字体/图标/品牌图形许可未审计 | OPEN | 分发前完成许可审计；记录来源 |
| BL-04 | 权限 | DSH Engineering Write / E05-D 门禁 | **CONDITIONAL** | 本任务仅文档；代码任务须单独授权 |
| BL-05 | 宿主 | Windows 11 21H2 低于 G2 安全基线 | OPEN | P0 纯 Mock；G2 前升级 24H2+ 或隔离宿主 |
| BL-06 | GitHub | 分支规则/合并权限未核验 | OPEN | 交付前核查；不直接改 main |
| BL-07 | 真实集成 | Codex/DSH/MiniMax/Antigravity 真实协议、额度、取消均 `UNVERIFIED` | OPEN | 独立验证任务；Mock 不算集成 |
| BL-08 | CI | 尚无 workflows；确定性门禁未落地 | OPEN | 获授权后按 WP 增建 |
| BL-09 | 资产 | `assets/` 不入库，远端不可复核 ZIP 字节 | ACCEPTED | 索引 + 本地哈希 + Human 提供副本 |
| BL-10 | 复核 | 独立复核人未指派 | OPEN | Human/协调者指派非实现节点 |
| BL-11 | 基线 | E0-001 报告仍在未合并分支 `9cc81d4` | OPEN | 与 ARCH-002 一并由 Human 决定合并顺序 |
| BL-12 | 范围 | E0-001 将 E0-002 定义为「设计原包核验」，本任务为「UI/UX 工程准备」 | **RESOLVED** | Human 已确认按 UI/UX 工程准备执行（2026-12-13） |
| BL-13 | 数据 | 设计 Tokens 副本入库方式未定 | OPEN | 建议固定只读副本 + lock；需 Human 确认 |

## 5. 复核与验收规则

- **执行者自述 ≠ 复核 ≠ 验收**：三者独立记录。
- 复核者必须未参与被复核的实现；复核结论须含方法、范围、差异与未尽事项。
- Human 验收须有可追溯决定（Issue 评论/验收记录），不得由 Agent 代签。
- 任一 17 条不变量违反 → 该阶段 `Failed/Blocked`，修复后重新复核。
- `Unverified` 是否允许二次确认放行，属于 [Unified Spec §12 待决项 #4](../design/README.md)；在 Human 拍板前按**禁止自动放行**执行。

## 6. 停止与回滚

| 场景 | 动作 |
| --- | --- |
| 契约/设计冲突无法裁决 | 停止集成，回到契约层；不各自改语义 |
| 安全或凭据风险 | 立即停止，保留证据，上报 Human |
| 远端推送失败 | 不 force；记录状态，等待授权重试 |
| 验收失败 | 保留候选与复核报告，新建修复任务；不覆盖历史证据 |

## 7. DB-02 记录

| 维度 | 状态 | 说明 |
| --- | --- | --- |
| execution | `succeeded` | 登记完成；未见真实运行 |
| review | `pending` | 需独立复核 AC 与阻碍完整性 |
| acceptance | `pending` | Human 最终验收 |
