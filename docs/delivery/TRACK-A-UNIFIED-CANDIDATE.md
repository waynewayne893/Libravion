# Track A unified Windows candidate

This candidate continues the existing integration branch from f8bf3df. It incorporates ZCode narrow-window UI (eb4e6b51) and the reviewed account source (b853456c) via the local review merges e45d47ca and cfd0c463, plus profile/settings and optional Google identity (83e2d9e). Astra draft/stop work, the dock, Codex composer and DSH GitHub MCP remain included.

Only an explicit null account proves Codex signed out; absent identity stays unconfirmed. Empty or malformed quota is not reported as read, and actual zero quota is still distinguishable. The no-provider acceptance mode refuses live GitHub MCP calls before credential lookup or transport.

Local evidence: frontend build succeeded and 194 frontend tests passed. Local host tests were blocked in dependency linking (MSVC LNK1104), so require same-commit Windows CI before using the packaged candidate. Windows runtime acceptance and actual provider or Google sign-in are pending. No real accounts, provider turns, or GitHub MCP requests were used in this integration.
