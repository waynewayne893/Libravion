//! Fixed diagnostics shared by the Mac connection UI and the opt-in probe.
//! Do not forward OS paths, server text, account identifiers or RPC bodies.
//! These hints never change host admission and never request a retry.
pub(crate) fn failure(reason: &str) -> (&'static str, &'static str) {
    match reason {
        "账户已登出或未认证" => return ("signed_out", "Codex 尚未登录。请在「Agent 与账户」核对 ChatGPT 登录。"),
        "仅允许官方 ChatGPT OAuth 订阅账户" => return ("account_type", "当前账户不符合 ChatGPT 订阅要求。请核对账户类型，不会切换到按量计费。"),
        "缺少可核验的账户标识" => return ("account_identity", "Codex 未提供可核验的账户标识。请核对官方登录和客户端版本。"),
        "账号状态已变化，请重新连接并核对账号和额度" |
        "连接期间账号信息不一致，请重新连接" |
        "请使用新连接核对账号" => return ("account_changed", "连接期间 Codex 账户发生变化。旧目录和额度已失效，请等待账户切换结束后重新连接。"),
        "请先断开已有连接" => return ("busy", "请先断开已有的 Codex 连接并确认退出。"),
        "请先在「Agent 与账户」中确认连接 Codex。" => return ("permission", "请在「Agent 与账户」中核验并允许本机运行 Codex。"),
        _ => {}
    }
    let any = |parts: &[&str]| parts.iter().any(|item| reason.contains(item));
    // Cleanup errors can be appended to an earlier failure. Never encourage
    // another launch while the original process or its group may still exist.
    if any(&["退出未确认", "退出状态未确认", "进程组", "无法确认退出", "；"]) {
        ("exit", "无法确认 Codex 进程已退出。请先核对退出状态，暂勿重复连接。")
    } else if any(&["超时", "timed out"]) {
        ("timeout", "Codex 响应超时。请检查网络和代理设置，确认原连接结束后再试。")
    } else if any(&["已禁用 Codex", "受限", "权限"]) {
        ("permission", "当前运行环境限制了 Codex 连接。请核对本机权限及离线模式。")
    } else if any(&["签名", "文件已变化", "程序版本", "安装位置"]) {
        ("identity", "Codex 程序或安装位置未通过核验。请在「Agent 与账户」中重新核验官方独立包。")
    } else if any(&["专属目录", "工作目录", "CODEX_HOME", "数据目录"]) {
        ("workspace", "Codex 隔离目录未通过检查。请保留原有数据，核对目录权限和可用空间。")
    } else if any(&["keyring", "钥匙串"]) {
        ("keyring", "Codex 无法核对系统钥匙串。请先检查当前用户的钥匙串是否可用。")
    } else if any(&["生效配置", "config/", "configRequirements/"]) {
        ("config", "Codex 配置未通过连接检查。请核对官方客户端配置，当前设置未被改写。")
    } else if any(&["workspaceRouting", "account/read 响应", "requiresOpenaiAuth"]) {
        ("account_response", "Codex 账户响应未通过核验。请核对客户端版本和官方登录，当前连接不可用。")
    } else if any(&["account/read", "account/updated", "账号", "账户"]) {
        ("account", "未能核实 Codex 账户。请检查官方登录与网络，暂时无法确认订阅状态。")
    } else if any(&["模型目录", "model/list"]) {
        ("catalog", "无法取得可核验的 Codex 模型目录。请核对网络与官方客户端版本后重新连接。")
    } else if reason.contains("initialize") {
        ("initialize", "未完成 Codex 协议握手。请核对官方客户端版本后重新连接。")
    } else {
        ("unclassified", "尚未确认 Codex 连接。请在「Agent 与账户」中重新检测客户端并核对连接状态。")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn account_evidence_is_specific_but_never_echoes_input_or_assumes_logout() {
        for (cause, expected) in [
            ("账户已登出或未认证", "signed_out"),
            ("仅允许官方 ChatGPT OAuth 订阅账户", "account_type"),
            ("缺少可核验的账户标识", "account_identity"),
            ("账号状态已变化，请重新连接并核对账号和额度", "account_changed"),
            ("account/read 响应缺少 account", "account_response"),
            ("Codex 未完成 account/read，错误码 -1", "account"),
            ("account/read · Codex 等待响应超时", "timeout"),
            ("账户已登出或未认证；子进程退出未确认，禁止重新连接", "exit"),
            ("initialize · 模型目录不完整", "catalog"),
            ("PRIVATE_FIXTURE keyring", "keyring"),
            ("PRIVATE_FIXTURE", "unclassified"),
        ] {
            let (code, notice) = failure(cause);
            assert_eq!(code, expected);
            assert!(!notice.contains("PRIVATE_FIXTURE"));
            if code != "signed_out" {
                assert!(!notice.contains("尚未登录"));
            }
        }
    }
}
