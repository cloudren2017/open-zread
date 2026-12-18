/**
 * Token Estimation & Counting
 *
 * Provides rough token estimation (character-based) and
 * API-based exact counting when available.
 */

/**
 * Default context window (tokens) when a model cannot be recognized.
 */
export const DEFAULT_CONTEXT_WINDOW = 256_000

/**
 * Maximum configurable context window (tokens).
 */
export const MAX_CONTEXT_WINDOW = 1_000_000

/**
 * Default and maximum output tokens per request.
 */
export const DEFAULT_MAX_OUTPUT_TOKENS = 32_768
export const MAX_OUTPUT_TOKENS = 32_768

function isCJKCodePoint(codePoint: number): boolean {
  return (
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) ||
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0x3040 && codePoint <= 0x30ff) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7af) ||
    (codePoint >= 0x3000 && codePoint <= 0x303f)
  )
}

/**
 * Rough token estimation: ~4 chars per token for ASCII, ~1 token per CJK char.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0
  let cjkChars = 0
  let otherChars = 0
  for (const char of text) {
    const codePoint = char.codePointAt(0) ?? 0
    if (isCJKCodePoint(codePoint)) {
      cjkChars++
    } else {
      otherChars += char.length
    }
  }
  return Math.ceil(cjkChars + otherChars / 4)
}

/**
 * Estimate tokens for a message array.
 * Accepts any message format with role and content.
 */
export function estimateMessagesTokens(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- token estimation works with any message format
  messages: Array<{ role: string; content: any }>,
): number {
  let total = 0
  for (const msg of messages) {
    if (typeof msg.content === 'string') {
      total += estimateTokens(msg.content)
    } else if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (block && typeof block === 'object') {
          if ('text' in block && typeof block.text === 'string') {
            total += estimateTokens(block.text)
          } else if ('thinking' in block && typeof block.thinking === 'string') {
            total += estimateTokens(block.thinking)
          } else if ('content' in block && typeof block.content === 'string') {
            total += estimateTokens(block.content)
          } else {
            // tool_use, image, etc - rough estimate
            total += estimateTokens(JSON.stringify(block))
          }
        }
      }
    }
  }
  return total
}

/**
 * Estimate tokens for a system prompt.
 */
export function estimateSystemPromptTokens(systemPrompt: string): number {
  return estimateTokens(systemPrompt)
}

/**
 * Count tokens from API usage response.
 */
export function getTokenCountFromUsage(usage: {
  input_tokens: number
  output_tokens: number
  cache_creation_input_tokens?: number
  cache_read_input_tokens?: number
}): number {
  return (
    usage.input_tokens +
    usage.output_tokens +
    (usage.cache_creation_input_tokens || 0) +
    (usage.cache_read_input_tokens || 0)
  )
}

/**
 * Clamp an explicit context window into the supported range.
 */
export function clampContextWindowSize(size: number): number {
  if (!Number.isFinite(size) || size <= 0) return DEFAULT_CONTEXT_WINDOW
  return Math.min(Math.floor(size), MAX_CONTEXT_WINDOW)
}

/**
 * Clamp/normalize max output tokens. Defaults to 32K, capped at 32K.
 */
export function clampMaxOutputTokens(tokens?: number): number {
  if (tokens === undefined || !Number.isFinite(tokens) || tokens <= 0) {
    return DEFAULT_MAX_OUTPUT_TOKENS
  }
  return Math.min(Math.floor(tokens), MAX_OUTPUT_TOKENS)
}

/**
 * Get the context window size for a model.
 * Explicit config override wins; otherwise infer from the model name,
 * falling back to DEFAULT_CONTEXT_WINDOW (256K).
 */
export function getContextWindowSize(model: string, contextWindow?: number): number {
  if (contextWindow !== undefined) {
    return clampContextWindowSize(contextWindow)
  }

  const modelLower = model.toLowerCase()

  // Anthropic model context windows
  if (modelLower.includes('opus-4') && modelLower.includes('1m')) return MAX_CONTEXT_WINDOW
  if (modelLower.includes('opus-4')) return 200_000
  if (modelLower.includes('sonnet-4')) return 200_000
  if (modelLower.includes('haiku-4')) return 200_000
  if (modelLower.includes('claude-3')) return 200_000

  // OpenAI model context windows
  if (modelLower.includes('gpt-4o')) return 128_000
  if (modelLower.includes('gpt-4-turbo')) return 128_000
  if (modelLower.includes('gpt-4-1')) return MAX_CONTEXT_WINDOW
  if (modelLower.includes('gpt-4')) return 128_000
  if (modelLower.includes('gpt-3.5')) return 16_385
  if (modelLower.includes('o1')) return 200_000
  if (modelLower.includes('o3')) return 200_000
  if (modelLower.includes('o4')) return 200_000

  // DeepSeek models
  if (modelLower.includes('deepseek')) return 128_000

  // GLM models (阿里云通义千问/GLM)
  if (modelLower.includes('glm')) return 128_000  // GLM-4/GLM-5 约 128k context
  if (modelLower.includes('qwen')) return 128_000  // 通义千问
  if (modelLower.includes('tongyi')) return 128_000

  // Other Chinese models
  if (modelLower.includes('yi')) return 32_000    // 零一万物
  if (modelLower.includes('baichuan')) return 32_000  // 百川

  // Default
  return DEFAULT_CONTEXT_WINDOW
}

/**
 * Auto-compact buffer: trigger compaction when within this many tokens of the limit.
 */
export const AUTOCOMPACT_BUFFER_TOKENS = 13_000

/**
 * Get the auto-compact threshold for a model.
 */
export function getAutoCompactThreshold(model: string, contextWindow?: number): number {
  return getContextWindowSize(model, contextWindow) - AUTOCOMPACT_BUFFER_TOKENS
}

/**
 * Model pricing (USD per token).
 */
export const MODEL_PRICING: Record<string, { input: number; output: number }> = {
  // Anthropic models
  'claude-opus-4-6': { input: 15 / 1_000_000, output: 75 / 1_000_000 },
  'claude-opus-4-5': { input: 15 / 1_000_000, output: 75 / 1_000_000 },
  'claude-sonnet-4-6': { input: 3 / 1_000_000, output: 15 / 1_000_000 },
  'claude-sonnet-4-5': { input: 3 / 1_000_000, output: 15 / 1_000_000 },
  'claude-haiku-4-5': { input: 0.8 / 1_000_000, output: 4 / 1_000_000 },
  'claude-3-5-sonnet': { input: 3 / 1_000_000, output: 15 / 1_000_000 },
  'claude-3-5-haiku': { input: 0.8 / 1_000_000, output: 4 / 1_000_000 },
  'claude-3-opus': { input: 15 / 1_000_000, output: 75 / 1_000_000 },

  // OpenAI models
  'gpt-4o': { input: 2.5 / 1_000_000, output: 10 / 1_000_000 },
  'gpt-4o-mini': { input: 0.15 / 1_000_000, output: 0.6 / 1_000_000 },
  'gpt-4-turbo': { input: 10 / 1_000_000, output: 30 / 1_000_000 },
  'gpt-4-1': { input: 2 / 1_000_000, output: 8 / 1_000_000 },
  'o1': { input: 15 / 1_000_000, output: 60 / 1_000_000 },
  'o3': { input: 10 / 1_000_000, output: 40 / 1_000_000 },
  'o4-mini': { input: 1.1 / 1_000_000, output: 4.4 / 1_000_000 },

  // DeepSeek models
  'deepseek-chat': { input: 0.27 / 1_000_000, output: 1.1 / 1_000_000 },
  'deepseek-reasoner': { input: 0.55 / 1_000_000, output: 2.19 / 1_000_000 },
}

/**
 * Estimate cost from usage and model.
 */
export function estimateCost(
  model: string,
  usage: { input_tokens: number; output_tokens: number },
): number {
  const pricing = Object.entries(MODEL_PRICING).find(([key]) =>
    model.includes(key),
  )?.[1] ?? { input: 3 / 1_000_000, output: 15 / 1_000_000 }

  return usage.input_tokens * pricing.input + usage.output_tokens * pricing.output
}
