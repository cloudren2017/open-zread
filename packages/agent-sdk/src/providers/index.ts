/**
 * LLM Provider Factory
 *
 * Creates the appropriate provider based on API type configuration.
 * Accepts both ApiType values and common provider IDs (e.g., 'anthropic', 'openai').
 */

export type { ApiType, LLMProvider, CreateMessageParams, CreateMessageResponse, NormalizedMessageParam, NormalizedContentBlock, NormalizedTool, NormalizedResponseBlock } from './types.js'

export { AnthropicProvider } from './anthropic.js'
export { OpenAIProvider } from './openai.js'
export { OpenAIResponsesProvider } from './openai-responses.js'

import type { ApiType, LLMProvider } from './types.js'
import { AnthropicProvider } from './anthropic.js'
import { OpenAIProvider } from './openai.js'
import { OpenAIResponsesProvider } from './openai-responses.js'

/**
 * Provider ID to ApiType mapping.
 * Allows users to pass 'anthropic' instead of 'anthropic-messages'.
 */
const PROVIDER_ID_TO_API_TYPE: Record<string, ApiType> = {
  'anthropic': 'anthropic-messages',
  'anthropic-messages': 'anthropic-messages',
  'openai': 'openai-completions',
  'openai-completions': 'openai-completions',
  'openai-compatible': 'openai-completions',
  'openai-responses': 'openai-responses',
  'responses': 'openai-responses',
  'deepseek': 'openai-completions',
  'zhipu': 'openai-completions',
  'qwen': 'openai-completions',
  'moonshot': 'openai-completions',
  'custom': 'openai-completions',
}

/**
 * Resolve the API protocol for a provider ID.
 *
 * Known provider IDs map directly to an API type. Unknown custom providers
 * fall back to the URL format: `/anthropic` endpoints use the Anthropic
 * Messages API, any other non-empty base URL defaults to OpenAI-compatible.
 */
export function resolveProviderApiType(providerId: string, baseURL?: string): ApiType | undefined {
  const mapped = PROVIDER_ID_TO_API_TYPE[providerId]
  if (mapped) {
    return mapped
  }

  const trimmedBaseUrl = baseURL?.trim() || ''
  if (!trimmedBaseUrl) {
    return undefined
  }

  return trimmedBaseUrl.toLowerCase().includes('/anthropic')
    ? 'anthropic-messages'
    : 'openai-completions'
}

/**
 * Create an LLM provider based on provider ID or API type.
 *
 * @param providerIdOrApiType - Provider ID ('anthropic', 'openai') or ApiType ('anthropic-messages', 'openai-completions')
 * @param opts - API credentials
 */
export function createProvider(
  providerIdOrApiType: string,
  opts: { apiKey?: string; baseURL?: string } = {},
): LLMProvider {
  const apiType = resolveProviderApiType(providerIdOrApiType, opts.baseURL)
  if (!apiType) {
    throw new Error(
      `Unsupported provider: ${providerIdOrApiType}. Set api_type (anthropic-messages | openai-completions | openai-responses) or provide a base_url. Supported: anthropic, openai, openai-compatible, deepseek, zhipu, qwen, moonshot, custom`,
    )
  }

  switch (apiType) {
    case 'anthropic-messages':
      return new AnthropicProvider(opts)
    case 'openai-completions':
      return new OpenAIProvider(opts)
    case 'openai-responses':
      return new OpenAIResponsesProvider(opts)
    default:
      throw new Error(`Unsupported API type: ${apiType}`)
  }
}
