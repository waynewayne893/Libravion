# Track D · 本机接入与运行稳定性

　　工作树 `Desktop/Libravion/native-runtime-readiness-030`，分支 `feat/native-runtime-readiness-030`。从 [#97](https://github.com/waynewayne893/Libravion/pull/97) 的 `0539ea59c7ca3730ca04a761eec207b1a8d830d6` 建立，已确认 #92、#94、#96 是祖先。目标是让发现、授权、连接、会话与恢复各自有可复核证据。保留原来的身份、计费和未知结果互锁。独立构建、临时配置和测试进程，不修改工作流、更新器或签发路径。

## 转交 Track A · 预集成原生测试

　　[Windows 作业 164371175870](https://github.com/waynewayne893/Libravion/actions/runs/53081222962/job/164371175870) 只有一项失败，679 项通过、4 项忽略。完整日志 SHA-256 为 `77c03af9e8210ec7cea3921069b3a44eb8715aaa04603ecc17df3e2e230d5bb3`。首个失败在 `native_preview/tests.rs:70` 的 JSON 解析。第 251、256 行是 `0539ea5` 联合时新增的断言。内部 `Request::Poll` 有 `serde(skip)`。公开的 `provider_request` 使用 `status`、`knownHistory` 和 `recent`，由驱动验证后构造内部请求。

　　请 Track A 仅替换 `apps/desktop/src-tauri/src/native_preview/tests.rs` 中以下两条调用，保持原断言和生产反序列化边界。无接口、权限或执行契约变动，无需改动 Track B 的任务状态。

```diff
-    let recent = ok(&h, json!({"op":"poll","known":[],"recent":true}));
+    let recent = h.handle(Request::Poll { known: Default::default(), recent: true }, |_| {}).unwrap();
@@
-    let unchanged = ok(&h, json!({"op":"poll","known":[tag],"recent":true}));
+    let unchanged = h.handle(Request::Poll { known: [tag.to_owned()].into(), recent: true }, |_| {}).unwrap();
```

　　已在 Mac ARM64 独立工作树以原始 SHA 复现同一行的 `unknown variant poll`。验证命令为 `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --bin Libravion native_preview::tests::dsh_preview_dynamic_config_streams_and_persists_public_text_only -- --exact --test-threads=1`。D 不改共享测试或 CI 选择器。原接入工作流只接受 #90 的目标分支与指定来源，#97 作为目标的后续分支需由集成人接入。

## 实施范围与检查点

- [√] 继承原生驱动、账户界面、运行时发现与 P1/P2 采样器。只在本线模块、测试和脚本中做增量。
- [ ] 核验接入状态、身份变化、异常退出与会话恢复。
- [ ] 按 P2 原口径重测联合版本，区分实机合成数据和真实客户端。
- [ ] 记录五家真实客户端证据和 Windows 清洁环境待验项。
