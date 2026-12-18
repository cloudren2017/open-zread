---
"@open-zread/cli": patch
---

支持阶段级模型与思考配置：

- 配置新增 `llm.stages.catalog` / `llm.stages.content`，可按阶段覆盖 `model`、`api_type`、`effort`、`enable_thinking`、`context_window`、`max_output_tokens` 与 `max_turns`；未配置的字段继续继承 `llm` 顶层配置，未知阶段与非法值被丢弃。
- 蓝图规划阶段（`generateWikiCatalog`）使用 `stages.catalog`，内容生成阶段（`generateWikiContent`）使用 `stages.content`；`max_turns` 优先级为调用方显式传入 > 阶段配置 > 阶段默认（内容生成 90，其余 30）。
- 启动日志会输出当前阶段、生效模型、`effort` 与 `maxTurns`，便于确认配置是否生效。
