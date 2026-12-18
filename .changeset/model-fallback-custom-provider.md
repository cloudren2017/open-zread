---
"@open-zread/cli": patch
---

支持自定义 provider 与模型降级：

- 配置新增 `llm.api_type`（显式指定 `anthropic-messages` / `openai-completions`）与 `llm.fallback_models`（同 provider 内按顺序回退的备用模型列表）。
- 未知 `provider` 配置了 `base_url` 时自动按 OpenAI 兼容协议处理，不再要求使用固定白名单 ID。
- 401/403 不再原地重试；模型不可用或可重试错误耗尽后自动切换备用模型，并在生成与同步 TUI 中显示降级提示（中英文文案）。
- 修复 `max_retries: 0` 被 SDK 默认重试次数覆盖的问题。
