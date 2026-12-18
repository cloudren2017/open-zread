import { readFile, writeFile } from 'fs/promises';
import { existsSync, readFileSync } from 'fs';
import { join, dirname } from 'path';
import { homedir } from 'os';
import { parse, stringify } from 'yaml';
import type { AppConfig, LLMApiType, LLMConfig, LLMEffort, LLMStageConfig, LLMStageName, ScanConfig } from '@open-zread/types';
import { ensureDir } from '../file-io';

const CONFIG_PATH = join(homedir(), '.zread', 'config.yaml');

const MAX_CONTEXT_WINDOW = 1_000_000;
const MAX_OUTPUT_TOKENS = 32_768;
const VALID_EFFORTS: readonly LLMEffort[] = ['low', 'medium', 'high', 'max'];
const MAX_MAX_TURNS = 200;
const STAGE_NAMES: readonly LLMStageName[] = ['catalog', 'content'];

/**
 * 默认配置 - 首次使用时的初始配置
 */
export const DEFAULT_CONFIG: AppConfig = {
  language: 'en',
  doc_language: 'en',
  llm: {
    provider: null,
    model: null,
    api_key: null,
    base_url: null,
  },
  concurrency: {
    max_concurrent: 1,
    max_retries: 0,  // 默认不重试，用户可配置
  },
};

export function getConfigPath(): string {
  return CONFIG_PATH;
}

/**
 * 检查配置是否为首次配置（LLM 未配置）
 */
export function isFirstTimeConfig(config: AppConfig): boolean {
  return config.llm.api_key === null;
}

export async function loadConfig(): Promise<AppConfig> {
  // 配置文件不存在，返回默认配置
  if (!existsSync(CONFIG_PATH)) {
    return DEFAULT_CONFIG;
  }

  try {
    const content = await readFile(CONFIG_PATH, 'utf-8');
    const rawConfig = parse(content);
    return validateConfig(rawConfig);
  } catch (error) {
    throw new Error(`Config file read failed: ${CONFIG_PATH}\nPlease ensure config file exists and format is correct`, { cause: error });
  }
}

/**
 * 同步加载配置（用于 CLI 启动时获取语言设置）
 */
export function loadConfigSync(): AppConfig | null {
  try {
    if (!existsSync(CONFIG_PATH)) return null;
    const content = readFileSync(CONFIG_PATH, 'utf-8');
    const rawConfig = parse(content);
    return validateConfig(rawConfig);
  } catch {
    return null;
  }
}

export function validateConfig(raw: unknown): AppConfig {
  if (!raw || typeof raw !== 'object') {
    return DEFAULT_CONFIG;
  }

  const config = raw as Record<string, unknown>;

  // 必需的顶级字段
  if (!config.language || !config.doc_language || !config.concurrency) {
    return DEFAULT_CONFIG;
  }

  // concurrency 字段验证
  const concurrency = config.concurrency as Record<string, unknown>;
  if (typeof concurrency.max_concurrent !== 'number' || typeof concurrency.max_retries !== 'number') {
    return DEFAULT_CONFIG;
  }

  // llm 字段验证（允许 null，表示待配置）
  const llm = (config.llm as Record<string, unknown>) || {
    provider: null,
    model: null,
    api_key: null,
    base_url: null,
  };

  const llmModel = llm.model as string | null;
  const llmConfig: LLMConfig = {
    provider: llm.provider as string | null,
    model: llmModel,
    api_key: llm.api_key as string | null,
    base_url: llm.base_url as string | null,
  };

  const fallbackModels = validateFallbackModels(llm.fallback_models, llmModel);
  if (fallbackModels) {
    llmConfig.fallback_models = fallbackModels;
  }

  const apiType = validateApiType(llm.api_type);
  if (apiType) {
    llmConfig.api_type = apiType;
  }

  const contextWindow = validatePositiveInt(llm.context_window, MAX_CONTEXT_WINDOW);
  if (contextWindow !== undefined) {
    llmConfig.context_window = contextWindow;
  }

  const maxOutputTokens = validatePositiveInt(llm.max_output_tokens, MAX_OUTPUT_TOKENS);
  if (maxOutputTokens !== undefined) {
    llmConfig.max_output_tokens = maxOutputTokens;
  }

  const effort = validateEffort(llm.effort);
  if (effort) {
    llmConfig.effort = effort;
  }

  if (typeof llm.enable_thinking === 'boolean') {
    llmConfig.enable_thinking = llm.enable_thinking;
  }

  const stages = validateStages(llm.stages);
  if (stages) {
    llmConfig.stages = stages;
  }

  // scan 字段验证（可选）
  const scan = validateScanConfig(config.scan);

  return {
    language: config.language as string,
    doc_language: config.doc_language as string,
    llm: llmConfig,
    concurrency: {
      max_concurrent: concurrency.max_concurrent as number,
      max_retries: concurrency.max_retries as number,
    },
    ...(scan ? { scan } : {}),
  };
}

function validateFallbackModels(raw: unknown, primaryModel: string | null): string[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }

  const seen = new Set<string>();
  const models: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const model = item.trim();
    if (!model || model === primaryModel || seen.has(model)) continue;
    seen.add(model);
    models.push(model);
  }

  return models.length > 0 ? models : undefined;
}

function validateApiType(raw: unknown): LLMApiType | undefined {
  if (raw === 'anthropic-messages' || raw === 'openai-completions' || raw === 'openai-responses') {
    return raw;
  }
  return undefined;
}

function validatePositiveInt(raw: unknown, max: number): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return undefined;
  }
  return Math.min(Math.floor(raw), max);
}

function validateEffort(raw: unknown): LLMEffort | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const normalized = raw.trim().toLowerCase() as LLMEffort;
  return VALID_EFFORTS.includes(normalized) ? normalized : undefined;
}

/**
 * 阶段级配置校验：仅接受 catalog / content 两个阶段，未知阶段与非法字段丢弃
 */
function validateStages(raw: unknown): Partial<Record<LLMStageName, LLMStageConfig>> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }

  const source = raw as Record<string, unknown>;
  const stages: Partial<Record<LLMStageName, LLMStageConfig>> = {};

  for (const name of STAGE_NAMES) {
    const stageRaw = source[name];
    if (!stageRaw || typeof stageRaw !== 'object' || Array.isArray(stageRaw)) {
      continue;
    }

    const stage = stageRaw as Record<string, unknown>;
    const validated: LLMStageConfig = {};

    if (typeof stage.model === 'string' && stage.model.trim()) {
      validated.model = stage.model.trim();
    }

    const apiType = validateApiType(stage.api_type);
    if (apiType) {
      validated.api_type = apiType;
    }

    const contextWindow = validatePositiveInt(stage.context_window, MAX_CONTEXT_WINDOW);
    if (contextWindow !== undefined) {
      validated.context_window = contextWindow;
    }

    const maxOutputTokens = validatePositiveInt(stage.max_output_tokens, MAX_OUTPUT_TOKENS);
    if (maxOutputTokens !== undefined) {
      validated.max_output_tokens = maxOutputTokens;
    }

    const effort = validateEffort(stage.effort);
    if (effort) {
      validated.effort = effort;
    }

    if (typeof stage.enable_thinking === 'boolean') {
      validated.enable_thinking = stage.enable_thinking;
    }

    const maxTurns = validatePositiveInt(stage.max_turns, MAX_MAX_TURNS);
    if (maxTurns !== undefined) {
      validated.max_turns = maxTurns;
    }

    if (Object.keys(validated).length > 0) {
      stages[name] = validated;
    }
  }

  return Object.keys(stages).length > 0 ? stages : undefined;
}

/**
 * 阶段级生效配置：stage 中配置的字段覆盖 llm 顶层，其余字段回落到顶层
 */
export interface ResolvedLlmConfig {
  model?: string;
  apiKey?: string;
  provider?: string;
  baseURL?: string;
  apiType?: LLMApiType;
  fallbackModels?: string[];
  contextWindow?: number;
  maxTokens?: number;
  effort?: LLMEffort;
  enableThinking?: boolean;
  maxTurns?: number;
}

export function resolveLlmForStage(config: AppConfig, stage?: LLMStageName): ResolvedLlmConfig {
  const llm = config.llm;
  const stageConfig = stage ? llm.stages?.[stage] : undefined;

  const pick = <T>(...values: Array<T | null | undefined>): T | undefined => {
    for (const value of values) {
      if (value !== null && value !== undefined) {
        return value;
      }
    }
    return undefined;
  };

  return {
    model: pick(stageConfig?.model, llm.model),
    apiKey: pick(llm.api_key),
    provider: pick(llm.provider),
    baseURL: pick(llm.base_url),
    apiType: pick(stageConfig?.api_type, llm.api_type),
    fallbackModels: pick(llm.fallback_models),
    contextWindow: pick(stageConfig?.context_window, llm.context_window),
    maxTokens: pick(stageConfig?.max_output_tokens, llm.max_output_tokens),
    effort: pick(stageConfig?.effort, llm.effort),
    enableThinking: pick(stageConfig?.enable_thinking, llm.enable_thinking),
    maxTurns: pick(stageConfig?.max_turns),
  };
}

function validateScanConfig(raw: unknown): ScanConfig | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined;
  }

  const exclude = (raw as Record<string, unknown>).exclude;
  if (!Array.isArray(exclude)) {
    return { exclude: [] };
  }

  return {
    exclude: exclude.filter((pattern): pattern is string => typeof pattern === 'string' && pattern.trim().length > 0),
  };
}

export async function saveConfig(config: AppConfig): Promise<void> {
  validateConfig(config);
  const yamlContent = stringify(config);
  await ensureDir(dirname(CONFIG_PATH));
  await writeFile(CONFIG_PATH, yamlContent, 'utf-8');
}

export function getDefaultLanguage(config: AppConfig): string {
  return config.language || config.doc_language || 'zh';
}
