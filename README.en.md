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
- **Codex-style Fork-Prefix Sampling (best-effort Prompt Cache reuse)**: when following the current session's model, reuses the current session's full projected prefix (including `system`, earlier turns, tool declarations, `toolHistory`, full tool outputs, and existing image/file blocks) with one appended prediction turn — maximizing accuracy while aiming for provider **Prompt Cache** hits (whether a hit occurs depends on the provider; input tokens grow with session length).
- **Privacy-preserving Standalone Mode & automatic fallback**: pinning a separate model (even if it matches the active session model) or hitting a non-forkable boundary, unexpected tool call, or assistant-voice bleed falls back cleanly to Standalone Mode — sending only trimmed recent text and tool names (up to 12 messages / 4,000 tokens; never images, attachments, tool arguments, or tool outputs). Usually makes one extra model call per reply; fallback, retries, or reroll may make more.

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
dsh plugin --profile desktop add ./dist/dsh-prompt-predictor-1.1.0.tgz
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
| Show prompt predictions | **On** | Predicts your next prompt inline after each assistant reply; turning off stops history reads and model calls. Usually one extra call per reply; fallback, retries, or reroll may make more. |
| Which model predicts | Off | Off (recommended): follows the current session model and reuses the full projected prefix (Prompt Cache hits depend on the provider) for highest accuracy. On: always uses the selected model in Standalone Mode with trimmed text and tool names only (bounded by standalone budgets; no images or tool outputs). |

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
    historyTokenBudget: 4000   # standalone/fallback mode only (fork mode follows session prefix length)
    historyMaxMessages: 12     # standalone/fallback mode only
    historyMessageChars: 2400  # standalone/fallback mode only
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
