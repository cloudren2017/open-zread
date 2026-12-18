import { describe, test, expect, afterEach } from 'bun:test'
import { OpenAIResponsesProvider } from '../openai-responses.js'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

function mockResponses(response: Record<string, unknown>, bodies: Array<Record<string, unknown>>, urls: string[]) {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    urls.push(String(input))
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
    return new Response(JSON.stringify(response), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch
}

describe('OpenAIResponsesProvider request mapping', () => {
  test('posts to /responses and maps the system prompt to instructions', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const urls: string[] = []
    mockResponses({
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'ok' }] }],
      usage: { input_tokens: 1, output_tokens: 1 },
    }, bodies, urls)

    const provider = new OpenAIResponsesProvider({ apiKey: 'test-key', baseURL: 'http://localhost/v1' })
    const res = await provider.createMessage({
      model: 'test-model',
      maxTokens: 100,
      system: '你是助手',
      messages: [{ role: 'user', content: 'hi' }],
    })

    expect(urls[0]).toBe('http://localhost/v1/responses')
    expect(bodies[0]?.instructions).toBe('你是助手')
    expect(bodies[0]?.max_output_tokens).toBe(100)
    expect(bodies[0]?.store).toBe(false)
    expect(bodies[0]?.messages).toBeUndefined()
    expect(bodies[0]?.previous_response_id).toBeUndefined()
    expect(bodies[0]?.input).toEqual([
      { role: 'user', content: [{ type: 'input_text', text: 'hi' }] },
    ])
    expect(res.content).toEqual([{ type: 'text', text: 'ok' }])
    expect(res.stopReason).toBe('end_turn')
  })

  test('maps tools to the flat Responses tool shape and passes reasoning/thinking flags', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const urls: string[] = []
    mockResponses({ output: [], usage: { input_tokens: 0, output_tokens: 0 } }, bodies, urls)

    const provider = new OpenAIResponsesProvider({ apiKey: 'test-key', baseURL: 'http://localhost/v1' })
    await provider.createMessage({
      model: 'test-model',
      maxTokens: 64,
      system: '',
      messages: [{ role: 'user', content: 'weather?' }],
      tools: [{
        name: 'get_weather',
        description: '获取天气',
        input_schema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
      }],
      effort: 'high',
      enableThinking: true,
    })

    const tools = bodies[0]?.tools as Array<Record<string, unknown>>
    expect(tools).toHaveLength(1)
    expect(tools[0]).toEqual({
      type: 'function',
      name: 'get_weather',
      description: '获取天气',
      parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
    })
    expect(bodies[0]?.reasoning).toEqual({ effort: 'high' })
    expect(bodies[0]?.enable_thinking).toBe(true)
    expect(bodies[0]?.instructions).toBeUndefined()
  })

  test('maps assistant tool_use and user tool_result to function_call / function_call_output items', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const urls: string[] = []
    mockResponses({ output: [], usage: { input_tokens: 0, output_tokens: 0 } }, bodies, urls)

    const provider = new OpenAIResponsesProvider({ apiKey: 'test-key', baseURL: 'http://localhost/v1' })
    await provider.createMessage({
      model: 'test-model',
      maxTokens: 64,
      system: '',
      messages: [
        { role: 'user', content: '北京天气？' },
        {
          role: 'assistant',
          content: [
            { type: 'reasoning', reasoning: '先查天气' },
            { type: 'text', text: '我查一下' },
            { type: 'tool_use', id: 'call_1', name: 'get_weather', input: { city: '北京' } },
          ],
        },
        {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 'call_1', content: '{"temp":21}' },
          ],
        },
      ],
    })

    expect(bodies[0]?.input).toEqual([
      { role: 'user', content: [{ type: 'input_text', text: '北京天气？' }] },
      { type: 'reasoning', content: [{ type: 'reasoning_text', text: '先查天气' }] },
      { role: 'assistant', content: [{ type: 'output_text', text: '我查一下' }] },
      { type: 'function_call', call_id: 'call_1', name: 'get_weather', arguments: '{"city":"北京"}' },
      { type: 'function_call_output', call_id: 'call_1', output: '{"temp":21}' },
    ])
  })
})

describe('OpenAIResponsesProvider response mapping', () => {
  test('maps reasoning, text and function_call output items with usage', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const urls: string[] = []
    mockResponses({
      status: 'completed',
      output: [
        { type: 'reasoning', content: [{ type: 'reasoning_text', text: '想一想' }] },
        { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '结果如下' }] },
        { type: 'function_call', call_id: 'call_9', name: 'get_weather', arguments: '{"city":"北京"}' },
      ],
      usage: { input_tokens: 12, output_tokens: 34, input_tokens_details: { cached_tokens: 5 } },
    }, bodies, urls)

    const provider = new OpenAIResponsesProvider({ apiKey: 'test-key', baseURL: 'http://localhost/v1' })
    const res = await provider.createMessage({
      model: 'test-model',
      maxTokens: 64,
      system: '',
      messages: [{ role: 'user', content: 'hi' }],
    })

    expect(res.content).toEqual([
      { type: 'reasoning', reasoning: '想一想' },
      { type: 'text', text: '结果如下' },
      { type: 'tool_use', id: 'call_9', name: 'get_weather', input: { city: '北京' } },
    ])
    expect(res.stopReason).toBe('tool_use')
    expect(res.usage).toEqual({ input_tokens: 12, output_tokens: 34, cache_read_input_tokens: 5 })
  })

  test('maps an incomplete response to max_tokens', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const urls: string[] = []
    mockResponses({
      status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' },
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '半截' }] }],
      usage: { input_tokens: 3, output_tokens: 64 },
    }, bodies, urls)

    const provider = new OpenAIResponsesProvider({ apiKey: 'test-key', baseURL: 'http://localhost/v1' })
    const res = await provider.createMessage({
      model: 'test-model',
      maxTokens: 64,
      system: '',
      messages: [{ role: 'user', content: 'hi' }],
    })

    expect(res.stopReason).toBe('max_tokens')
  })

  test('surfaces HTTP errors with the status attached', async () => {
    globalThis.fetch = (async () => new Response('{"error":{"message":"bad"}}', { status: 403 })) as unknown as typeof fetch

    const provider = new OpenAIResponsesProvider({ apiKey: 'test-key', baseURL: 'http://localhost/v1' })
    await expect(provider.createMessage({
      model: 'test-model',
      maxTokens: 8,
      system: '',
      messages: [{ role: 'user', content: 'hi' }],
    })).rejects.toThrow('OpenAI Responses API error: 403')
  })
})
