---
"@open-zread/cli": patch
---

新增可选的无状态 OpenAI Responses 协议：

- 配置新增 `llm.api_type: openai-responses`（默认仍为 `openai-completions`，不影响现有网关），也可用 `provider: responses` 选择。
- 新实现按 `/v1/responses` 协议发送，`store: false` 且不依赖 `previous_response_id`，每轮都携带完整 `input`，压缩与模型降级链路无需改动。
- 消息块映射：`text` → `input_text` / `output_text`，`tool_use` → `function_call`，`tool_result` → `function_call_output`，`image` → `input_image`，`reasoning` / `thinking` → `reasoning` 项；`system` 走 `instructions`。
- 思考强度走 `reasoning.effort`，并透传 `enable_thinking`；响应侧解析 `reasoning` / `message` / `function_call`，`incomplete` + `max_output_tokens` 映射为 `max_tokens`，`input_tokens_details.cached_tokens` 映射为 `cache_read_input_tokens`。
