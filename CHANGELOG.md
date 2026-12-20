# Changelog

All notable changes to `dsh-prompt-predictor` are documented in this file.

## [1.1.0] - 2026-12-20

**中文**

### 新增与优化

- 实现 **Codex 同款上下文前缀采样（Fork-Prefix Sampling）**：跟随当前会话模型时，直接继承父会话的 `requestHeader`（工具声明与配置）、`toolHistory` 与完整原生 `messages` 前缀，在末尾追加单条 `<composer_prediction_mode>` 预测指令；模型可完整看到真实文件修改、命令输出与测试报错，并直接命中服务端 Prompt Cache（返回 `mode` 与 `usage.cacheReadTokens`）。
- 增强工具调用拦截与角色防泄漏：流式检测到模型尝试调用工具或滑回助手口吻时立即拦截，并自动回退为带工具目标与报错摘要的独立模式。
- 全面升级预测提示词：强化用户语气/简短度锚定、针对助手提问/未验代码/测试失败/方案确认等场景的精准预测，并严格执行 `SKIP` 纪律。

**English**

### Added & Improved

- Implemented **Codex-style Fork-Prefix Sampling**: when following the active session model, reuses the parent turn's exact `requestHeader` (tools & config), `toolHistory`, and native `messages` prefix with one appended `<composer_prediction_mode>` turn, giving full visibility into edited files, command outputs, and errors while hitting provider Prompt Cache (reporting `mode` and `usage.cacheReadTokens`).
- Added real-time tool-call interception and assistant-voice leak filtering with automatic fallback to a tool-aware Standalone Mode.
- Upgraded prediction prompting for stronger user-voice fidelity, concrete follow-up prioritization (answering assistant questions, verifying edits, fixing failures, executing proposed plans), and strict `SKIP` discipline.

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
