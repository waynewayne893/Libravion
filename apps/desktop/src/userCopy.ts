// The words the person in front of the app reads when the runtime cannot
// confirm that a task has ended.
//
// The technical detail - process groups, exit codes, the ownership of the
// connection - belongs in the logs and in the disclosure document. Here it
// is someone deciding whether to keep working, so the copy says what is
// known, what is not, and what to do next, in the words of the app.
//
// The account center holds its copy to a vocabulary of its own (no ACP, no
// PID, no Runtime ID). These are the same rule for the surfaces that talk
// about a running task.

export const PROCESS_UNKNOWN_TITLE = '还没确认后台任务是否已结束'
export const PROCESS_UNKNOWN_LABEL = '还没确认后台任务是否已结束，暂时不能发起新连接'
export const PROCESS_UNKNOWN_DETAIL = '系统暂时不能重连或派工。复核后台任务退出后，可以继续使用。'
export const PROCESS_UNKNOWN_RECHECK = '复核后台任务退出'
export const PROCESS_STARTED_LABEL = '后台任务已启动'
export const PROCESS_EXITED_LABEL = '后台任务提前退出'
export const PROCESS_IDENTITY_LABEL = '后台任务身份与权限'
