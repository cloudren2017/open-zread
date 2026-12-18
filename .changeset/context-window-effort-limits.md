---
"@open-zread/cli": patch
---

支持自定义上下文窗口、输出长度与思考强度配置：

- 配置新增 `llm.context_window`（最大 1M，未配置时按模型名推断，无法识别默认 256K）、`llm.max_output_tokens`（默认与上限均为 32K）、`llm.effort`（`low` / `medium` / `high` / `max`，默认 `high`）与 `llm.enable_thinking`（OpenAI 兼容接口透传 `enable_thinking`）。
- OpenAI 兼容请求传递 `reasoning_effort` 与 `enable_thinking`，Anthropic 请求传递 `output_config.effort`。
- token 估算按 CJK 字符加权，并将系统提示与工具定义开销计入自动压缩判断。
- 修正输出 `max_tokens` 校验错误被误判为上下文超长的问题。
