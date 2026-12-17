# 独立复核 · 最小增量复核清单

复核对象：minimax/m5-c-live-b1-compat 候选（Commit/Tree/Parent 见交付报告）。

## 必查

1. Overlay 与门禁一致性：CHAT_ONLY_REQUIRED_DISABLED（59）与 CHAT_ONLY_REQUIRED_ENABLED（pwsh-sandbox）在 Overlay、evaluate_effective_chat_gate 与 Gate::verify() 三处一致；必需禁用项必须为布尔 true，!!js 字符串一律拒绝。
2. pwsh-sandbox 保留启用的依据：permission 必需注入 shell 且在缺失受限执行器时抛错（dsh-permission-presets/lib/index.js:188-207）；复核者应独立确认该依赖链。
3. 私有内容边界：session_private_content_disabled=true 被显式拒绝；libravion_host_zero_retention、dsh_native_private_content_storage、all_log_upload_disabled、api_route_disabled 为必需字段。
4. dsh-home 规则：空或 profiles/acp/ 四文件 4/4 精确哈希；home 级 cordis.patch.yml、.credentials.yaml、.env、node_modules、其他 profile 目录一律拒绝；哈希校验不得持有拒绝写入的句柄。
5. sessions 规则：仅 <projectKey(cwd)>/<encodeSegment(id)>/session.v4.jsonl.zstd 与 session.lock；瞬时 .tmp 仅在 Phase::Running 允许；_no-cwd、错误 projectKey、扁平 .jsonl、嵌套子目录、未知扩展名与重解析点一律拒绝。
6. projectKey / encodeSegment 与 rc.3 源码一致：与 dsh-session-persistence-jsonl/lib/index.js（062bedf0…）逐条比对，包括 UTF-16 码元、~XXXX 大写、. 与 .. 特例、251 单位截断与 root 回退。
7. 既有成果未回退：APPROVED_MANIFEST_SHA256 = None、#21 离线语义、Phase A UNKNOWN 恢复、所有权与授权预算、Codex Runtime、SQLite v7、M4/M5 治理核心、全量安装盘点无通配符豁免。

## 测试矩阵

T-B1-01～T-B1-08 全绿；并复现修复前反例（!!js 禁用、扁平 sessions/one.jsonl、home 级补丁、伪造私有内容禁用）。

## 证据要求

Rust 测试、Node、SQL、TypeScript、Vite、Windows Release 与隔离 GUI 的原始日志、逐项 SHA-256 与 EXE 哈希；复核环境若缺工具链，必须显式标注未验证项。
