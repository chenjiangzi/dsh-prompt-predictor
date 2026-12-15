# Changelog

All notable changes to `dsh-prompt-predictor` are documented in this file.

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
