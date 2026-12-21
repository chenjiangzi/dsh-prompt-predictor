# dsh-prompt-predictor

[English](./README.en.md)

为 [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/dsh) 打造的 **Codex 风格输入提示词预测** 独立插件。

专注做好一件事：助手完成回复、输入框为空时，在原位以灰色 ghost text 预测你的下一条提示词。

## 特性

- **原位灰字预测（纯视图叠层）**：不修改 Lexical 文档状态，自动匹配输入框字体与内边距并隐藏原生占位符。
- **只填不发**：按 `Tab` 将预测写入可编辑草稿（可继续修改或 `Ctrl+Z` 撤回），绝不自动发送。
- **零干扰交互**：
  - 按 `Esc` 忽略本回合预测；
  - 开始输入自动隐藏，未采纳时删空草稿即从本回合缓存无感恢复（不重复调用模型）；
  - 点击灰字末尾 `↻` 或按 `Alt+↓` 换一条候选（自动避开已展示建议）；
  - 严格限定在当前会话输入框聚焦时响应快捷键，不抢占中文 IME 组字、`/` 指令、`@` 引用菜单、弹窗或其他会话/顶栏焦点。
- **独立可控**：支持在 `设置 → 提示词预测` 随时开关，或为预测单独指定一个响应更快的轻量模型（默认跟随当前会话模型）。
- **Codex 风格上下文前缀复用（Fork-Prefix Sampling）**：跟随当前会话模型时，复用当前会话完整投影前缀（含 `system`、历史轮次、工具声明、完整工具输出及历史中已有的图片/文件块），在末尾追加单条预测指令，争取命中服务端 **Prompt Cache**（是否命中取决于服务商；输入 token 随会话长度增长）。
- **隐私隔离的独立模式与自动兜底**：在设置页固定指定独立模型（即使与当前会话模型相同）或前缀不可复用 / 流式拦截到意外工具调用或助手口吻泄漏时，自动走轻量独立模式——只发送裁剪后的最近文字与工具名称（最多 12 条 / 4000 token，不读图片、附件、工具参数与工具输出正文）。每次回复通常多一次预测调用，触发回退、重试或换一条时可能多次。

## 安装

### 方式一：直接从 GitHub 安装（推荐）

桌面端（`desktop` profile）：

```sh
dsh plugin --profile desktop add github:chenjiangzi/dsh-prompt-predictor
```

Web 端（`web` profile）：

```sh
dsh plugin --profile web add github:chenjiangzi/dsh-prompt-predictor
```

安装后确认目标 profile 的 `package.json` 中 `dsh.profile.bundles` 包含 `"dsh-prompt-predictor"`，重启 DeepSeek Harness 即可生效。

### 方式二：从源码本地安装

```sh
git clone https://github.com/chenjiangzi/dsh-prompt-predictor.git
cd dsh-prompt-predictor
npm run pack
dsh plugin --profile desktop add ./dist/dsh-prompt-predictor-1.1.0.tgz
```

## 使用方式

| 操作 | 效果 |
| --- | --- |
| `Tab` | 将预测文本填入输入框草稿（不发送，可继续编辑或 `Ctrl+Z` 撤回） |
| `Esc` | 忽略本回合预测并恢复原生占位符 |
| `Alt+↓` 或点击 `↻` | 重新生成另一条预测（自动避开已展示的候选） |
| 直接打字 / 清空草稿 | 打字立即隐藏灰字；未采纳时删空草稿瞬时恢复本回合缓存（0 次额外请求） |

## 设置

入口：`设置 → 提示词预测`

| 选项 | 默认 | 说明 |
| --- | --- | --- |
| 显示输入预测 | **开** | 助手回复结束后在空输入框原位预测下一条提示词；关闭后不读历史、不发请求。每次回复通常多一次预测调用，回退、重试或换一条可能多次。 |
| 用哪个模型预测 | 关 | 关（推荐）：跟随当前会话模型，复用完整投影前缀（争取 Prompt Cache 命中，取决于服务商），准确度最高。开：固定用下拉选定的独立模型，仅发裁剪后的文字与工具名称（受独立模式预算限制，不读图片与工具输出）。 |

## 配置（profile YAML 可选覆盖）

前 4 项由设置页托管，后 6 项为运维上限（不暴露在界面上）：

```yaml
- id: dsh-prompt-predictor
  name: dsh-prompt-predictor
  config:
    # 设置页托管
    enabled: true              # 是否启用输入预测（默认开）
    useCustomModel: false      # 是否固定使用预测专用模型
    predictProvider: ""        # 空 = 跟随会话模型
    predictModel: ""

    # 运维上限
    maxChars: 400              # 预测文本字符上限
    maxOutputTokens: 320       # 预测输出 token 预算
    timeoutMs: 25000           # 单次预测超时（毫秒）
    historyTokenBudget: 4000   # 仅独立/回退模式生效：最近上下文 token 预算（前缀复用模式随会话增长）
    historyMaxMessages: 12     # 仅独立/回退模式生效：最多读取最近多少条消息
    historyMessageChars: 2400  # 仅独立/回退模式生效：单条历史消息字符上限
```

## 开发与测试

```sh
npm run check
npm test
npm run pack
```

## License

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](./LICENSE)

[MIT + NO CLAUDE License (MITNC-1.0)](./LICENSE) (`LicenseRef-MITNC-1.0`)
