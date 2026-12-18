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
export type LLMApiType = 'anthropic-messages' | 'openai-completions';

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
