import { describe, test, expect } from 'bun:test'
import { QueryEngine } from '../engine.js'
import { DEFAULT_RETRY_CONFIG } from '../utils/retry.js'
import type { LLMProvider, CreateMessageParams, CreateMessageResponse } from '../providers/types.js'
import type { SDKMessage, SDKResultMessage } from '../types.js'

function errorWithStatus(message: string, status: number): Error {
  return Object.assign(new Error(message), { status })
}

function createEngine(provider: LLMProvider, fallbackModels?: string[]): QueryEngine {
  return new QueryEngine({
    cwd: '/tmp',
    model: 'primary',
    fallbackModels,
    provider,
    tools: [],
    systemPrompt: 'You are a test agent.',
    maxTurns: 2,
    maxTokens: 100,
    canUseTool: async () => ({ behavior: 'allow' }),
    includePartialMessages: false,
    retryConfig: { ...DEFAULT_RETRY_CONFIG, maxRetries: 0 },
  })
}

function successResponse(text: string): CreateMessageResponse {
  return {
    content: [{ type: 'text', text }],
    stopReason: 'end_turn',
    usage: { input_tokens: 1, output_tokens: 1 },
  }
}

async function collect(engine: QueryEngine, prompt: string): Promise<SDKMessage[]> {
  const events: SDKMessage[] = []
  for await (const event of engine.submitMessage(prompt)) {
    events.push(event)
  }
  return events
}

function findResult(events: SDKMessage[]): SDKResultMessage | undefined {
  return events.find((event): event is SDKResultMessage => event.type === 'result')
}

describe('QueryEngine model fallback', () => {
  test('falls back on model unavailable and stays on fallback for later turns', async () => {
    const calls: string[] = []
    const provider: LLMProvider = {
      apiType: 'openai-completions',
      async createMessage(params: CreateMessageParams): Promise<CreateMessageResponse> {
        calls.push(params.model)
        if (params.model === 'primary') {
          throw errorWithStatus('OpenAI API error: 404 Not Found: model_not_found', 404)
        }
        return successResponse('ok from backup')
      },
    }

    const engine = createEngine(provider, ['backup'])
    const events = await collect(engine, 'hello')

    const fallbackEvents = events.filter((e) => e.type === 'model_fallback')
    expect(fallbackEvents).toEqual([
      {
        type: 'model_fallback',
        from: 'primary',
        to: 'backup',
        reason: expect.stringContaining('API error'),
      },
    ])
    expect(events.some((e) => e.type === 'assistant')).toBe(true)
    expect(findResult(events)?.subtype).toBe('success')
    expect(calls).toEqual(['primary', 'backup'])

    const secondEvents = await collect(engine, 'again')
    expect(secondEvents.some((e) => e.type === 'model_fallback')).toBe(false)
    expect(calls).toEqual(['primary', 'backup', 'backup'])
  })

  test('does not fall back on auth errors', async () => {
    const calls: string[] = []
    const provider: LLMProvider = {
      apiType: 'openai-completions',
      async createMessage(params: CreateMessageParams): Promise<CreateMessageResponse> {
        calls.push(params.model)
        throw errorWithStatus('401 Unauthorized', 401)
      },
    }

    const engine = createEngine(provider, ['backup'])
    const events = await collect(engine, 'hello')

    expect(events.some((e) => e.type === 'model_fallback')).toBe(false)
    expect(findResult(events)?.subtype).toBe('error')
    expect(calls).toEqual(['primary'])
  })

  test('reports all attempted models when the whole chain fails', async () => {
    const calls: string[] = []
    const provider: LLMProvider = {
      apiType: 'openai-completions',
      async createMessage(params: CreateMessageParams): Promise<CreateMessageResponse> {
        calls.push(params.model)
        throw errorWithStatus('model unavailable', 404)
      },
    }

    const engine = createEngine(provider, ['backup'])
    const events = await collect(engine, 'hello')

    const result = findResult(events)
    expect(result?.subtype).toBe('error')
    expect(result?.errors?.join('\n')).toContain('primary -> backup')
    expect(calls).toEqual(['primary', 'backup'])
  })
})
