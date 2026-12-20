# dsh-prompt-predictor

[中文](./README.md)

A standalone **Codex-style inline prompt prediction** plugin for [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/dsh).

Focused on one thing: after the assistant finishes replying and the composer is empty, ghosts your most likely concrete next prompt right inside the input box.

## Features

- **View-only inline ghost text**: never mutates Lexical document state; mirrors computed editor typography and padding while hiding the native placeholder.
- **Insert, never auto-send**: press `Tab` to insert an editable draft (supports `Ctrl+Z` undo); never sends automatically.
- **Non-intrusive controls**:
  - `Esc` dismisses the prediction for that turn;
  - Typing hides it immediately; clearing an unaccepted draft restores the cached turn prediction with zero extra model calls;
  - Click `↻` or press `Alt+↓` to reroll another candidate while avoiding previously shown ones;
  - Strictly scoped to the focused composer of the active session; respects CJK IME composition, `/` command and `@` mention menus, dialogs, and focus outside the composer.
- **Dedicated settings**: toggle on/off anytime or pin a fast lightweight model under `Settings → Prompt Predictor` (follows the current session model by default).
- **Codex-style Fork-Prefix Sampling (Prompt Cache reuse)**: when following the current session's model, preserves the parent turn's exact `system`, tool declarations, `toolHistory`, and native `messages` prefix (seeing actual edited files, command outputs, and test failures) and appends a single prediction turn — maximizing accuracy while hitting provider **Prompt Cache**.
- **Automatic tool-aware fallback**: when a different custom model is pinned (or if a fork attempt tries to invoke a tool or slips into assistant voice), falls back cleanly to a concise tool-aware standalone pass.

## Installation

### From GitHub (recommended)

Desktop profile:

```sh
dsh plugin --profile desktop add github:chenjiangzi/dsh-prompt-predictor
```

Web profile:

```sh
dsh plugin --profile web add github:chenjiangzi/dsh-prompt-predictor
```

Make sure `"dsh-prompt-predictor"` is listed in `dsh.profile.bundles` inside the target profile's `package.json`, then restart DeepSeek Harness.

### From local source

```sh
git clone https://github.com/chenjiangzi/dsh-prompt-predictor.git
cd dsh-prompt-predictor
npm run pack
dsh plugin --profile desktop add ./dist/dsh-prompt-predictor-1.0.0.tgz
```

## Usage

| Action | Behavior |
| --- | --- |
| `Tab` | Insert the predicted prompt into the composer as an editable draft (never sends) |
| `Esc` | Dismiss the prediction for this turn and restore the native placeholder |
| `Alt+↓` or click `↻` | Request a different candidate while avoiding already-shown suggestions |
| Type / Clear draft | Typing hides ghost text; clearing an unaccepted draft restores the cached prediction with 0 extra requests |

## Settings

Entry: `Settings → Prompt Predictor`

| Option | Default | Behavior |
| --- | --- | --- |
| Show prompt predictions | **On** | Predicts your next prompt inline after each assistant reply; turning off stops history reads and model calls. |
| Which model predicts | Off | Off (recommended): follows the current session model to reuse the exact prefix and Prompt Cache for highest accuracy. On: pins a separate model. |

## Configuration (optional profile YAML overrides)

The first 4 keys are managed by the Settings page; the last 6 are operational caps:

```yaml
- id: dsh-prompt-predictor
  name: dsh-prompt-predictor
  config:
    # managed by the Settings page
    enabled: true
    useCustomModel: false
    predictProvider: ""
    predictModel: ""

    # operational caps
    maxChars: 400
    maxOutputTokens: 320
    timeoutMs: 25000
    historyTokenBudget: 4000
    historyMaxMessages: 12
    historyMessageChars: 2400
```

## Development & Tests

```sh
npm run check
npm test
npm run pack
```

## License

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](./LICENSE)

[MIT + NO CLAUDE License (MITNC-1.0)](./LICENSE) (`LicenseRef-MITNC-1.0`)
