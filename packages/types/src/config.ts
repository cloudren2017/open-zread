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
