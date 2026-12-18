/**
 * Configuration Types
 *
 * Application configuration structure
 */

/**
 * AppConfig - Configuration
 */
/**
 * LLM API protocol type
 */
export type LLMApiType = 'anthropic-messages' | 'openai-completions' | 'openai-responses';

/**
 * LLM reasoning effort levels
 */
export type LLMEffort = 'low' | 'medium' | 'high' | 'max';

/**
 * 生成阶段名：catalog = 蓝图/目录规划，content = Wiki 内容生成
 */
export type LLMStageName = 'catalog' | 'content';

/**
 * LLMStageConfig - 阶段级覆盖配置
 *
 * 未配置的字段继承 llm 顶层配置；max_turns 为该阶段 Agent 的最大轮次
 */
export interface LLMStageConfig {
  model?: string | null;
  api_type?: LLMApiType | null;
  context_window?: number | null;
  max_output_tokens?: number | null;
  effort?: LLMEffort | null;
  enable_thinking?: boolean | null;
  max_turns?: number | null;
}

/**
 * LLMConfig - LLM Provider Configuration
 *
 * 部分字段可为 null，表示待配置状态
 */
export interface LLMConfig {
  provider: string | null;
  model: string | null;
  /** 主模型不可用/重试耗尽后依次尝试的备用模型（同 provider） */
  fallback_models?: string[];
  /** 显式 API 协议；未配置时按 base_url → provider → model 推断 */
  api_type?: LLMApiType | null;
  /** 模型上下文窗口（tokens）；未配置时按模型名推断，无法推断默认 256K，最大 1M */
  context_window?: number | null;
  /** 单次最大输出 tokens；默认 32K，最大 32K */
  max_output_tokens?: number | null;
  /** 思考强度：low | medium | high | max；默认 high，最大 max */
  effort?: LLMEffort | null;
  /** OpenAI 兼容接口透传 enable_thinking：true 开启思考模式 */
  enable_thinking?: boolean | null;
  api_key: string | null;
  base_url: string | null;
  /** 阶段级覆盖：catalog（蓝图）/ content（内容生成） */
  stages?: Partial<Record<LLMStageName, LLMStageConfig>> | null;
}

/**
 * ScanConfig - 文件扫描配置
 *
 * exclude: 额外忽略规则，语法同 .gitignore，追加在内置规则与忽略文件之后
 */
export interface ScanConfig {
  exclude: string[];
}

/**
 * AppConfig - Configuration
 */
export interface AppConfig {
  language: string;
  doc_language: string;
  llm: LLMConfig;
  concurrency: {
    max_concurrent: number;
    max_retries: number;
  };
  scan?: ScanConfig;
}
