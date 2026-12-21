# Changelog

All notable changes to `dsh-prompt-predictor` are documented in this file.

## [1.1.0] - 2026-12-20

**中文**

### 新增与优化

- 实现 **Codex 风格上下文前缀采样（Fork-Prefix Sampling）**：跟随当前会话模型时，复用当前会话完整投影前缀（含 `system`、历史轮次、工具声明、`toolHistory`、完整工具输出及历史中已有的图片/文件块），在末尾追加单条 `<composer_prediction_mode>` 预测指令，争取命中服务端 Prompt Cache（是否命中取决于服务商；返回 `mode` 与 `usage.cacheReadTokens`）。
- 隐私边界与流式安全兜底：按真实 DSH `StreamChunk` 协议（`block-start.blockType` / `tool-call-delta` / `block-end.block` / `finish.reason.kind === 'tool-calls'`）在首个工具块即时拦截，并收紧助手口吻过滤避免误杀正常用户计划句；固定指定独立模型（即使与会话同模型）或触发回退时走独立模式，仅发裁剪后的最近文字与工具名称（最多 12 条 / 4000 token，不发送图片、附件、工具参数与工具输出正文）。
- 明确预算与调用口径：`historyTokenBudget` / `historyMaxMessages` / `historyMessageChars` 仅约束独立/回退模式，前缀复用模式成本随会话增长；每次回复通常多一次预测调用，回退、重试或换一条时可能多次。
- 全面升级预测提示词：强化用户语气/简短度锚定、针对助手提问/未验代码/测试失败/方案确认等场景的精准预测、统一中和包装标签防注入，并严格执行 `SKIP` 纪律。

**English**

### Added & Improved

- Implemented **Codex-style Fork-Prefix Sampling**: when following the active session model, reuses the current session's full projected prefix (`system`, earlier turns, tool declarations, `toolHistory`, complete tool outputs, and existing image/file blocks) with one appended `<composer_prediction_mode>` turn, aiming for provider Prompt Cache hits (best-effort depending on provider; reports `mode` and `usage.cacheReadTokens`).
- Hardened stream interception and standalone privacy boundaries: matches the real DSH `StreamChunk` protocol (`block-start.blockType` / `tool-call-delta` / `block-end.block` / `finish.reason.kind === 'tool-calls'`) to abort on the very first tool chunk, tightened assistant-voice filtering so legitimate first-person user plans are never dropped, and kept pinned custom models (even matching the session model) and fallbacks on privacy-preserving Standalone Mode (trimmed recent text and tool names only — no images, attachments, raw tool arguments, or tool outputs).
- Clarified budget and billing semantics: `historyTokenBudget` / `historyMaxMessages` / `historyMessageChars` apply to Standalone Mode only, fork-prefix input grows with session length, and fallback/retries/reroll may add model calls beyond the usual single prediction call per reply.
- Upgraded prediction prompting for stronger user-voice fidelity, concrete follow-up prioritization, full wrapper-tag neutralization, and strict `SKIP` discipline.

## [1.0.0] - 2026-12-15

**中文**

### 新增

- 首个独立版本：为 DeepSeek Harness 提供纯粹的 Codex 风格输入提示词预测功能（不包含改写按钮、规则集或斜杠命令）。
- 助手回复结束后在空输入框原位展示灰字预测，支持 `Tab` 填入草稿不发送、`Esc` 忽略、`↻` / `Alt+↓` 换一条以及本回合缓存复用。
- 内置 `设置 → 提示词预测` 页面，支持随时开关与独立指定预测模型（兼容 `remote.models.catalog()` 与旧版 `remote.session.modelCatalog()`）。
- 严格限定快捷键作用域在当前会话输入框内，防护中文 IME 组字、菜单弹窗与跨会话焦点。

**English**

### Added

- Initial standalone release: pure Codex-style inline composer prompt predictions for DeepSeek Harness without rewrite buttons, rule sets, or slash commands.
- View-only ghost overlay after each completed assistant turn with `Tab` insert (never auto-sends), `Esc` dismiss, `↻` / `Alt+↓` reroll, and per-turn cache reuse.
- Dedicated `Settings → Prompt Predictor` page with live enable toggle and optional pinned prediction model picker (supporting both `remote.models.catalog()` and legacy `remote.session.modelCatalog()`).
- Strict composer-scoped keyboard handling with CJK IME, open popup, and cross-session focus guards.
