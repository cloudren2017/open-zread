import { describe, test, expect } from 'bun:test'
import { createProvider, resolveProviderApiType } from '../index.js'
import { createAgent } from '../../agent.js'

describe('provider resolution', () => {
  test('known provider IDs map to API types', () => {
    expect(resolveProviderApiType('anthropic')).toBe('anthropic-messages')
    expect(resolveProviderApiType('openai')).toBe('openai-completions')
    expect(resolveProviderApiType('deepseek')).toBe('openai-completions')
    expect(resolveProviderApiType('custom')).toBe('openai-completions')
  })

  test('unknown provider with base_url defaults to openai-completions', () => {
    expect(resolveProviderApiType('testcommany', 'http://10.111.32.151:3001/v1')).toBe('openai-completions')

    const provider = createProvider('testcommany', {
      apiKey: 'test-key',
      baseURL: 'http://10.111.32.151:3001/v1',
    })
    expect(provider.apiType).toBe('openai-completions')
  })

  test('unknown provider with /anthropic base_url maps to anthropic-messages', () => {
    expect(resolveProviderApiType('testcommany', 'https://gateway.example.com/anthropic')).toBe('anthropic-messages')
  })

  test('openai-responses is selectable by api type or provider id', () => {
    expect(resolveProviderApiType('openai-responses')).toBe('openai-responses')
    expect(resolveProviderApiType('responses')).toBe('openai-responses')

    const provider = createProvider('openai-responses', {
      apiKey: 'test-key',
      baseURL: 'http://10.111.32.151:3001/v1',
    })
    expect(provider.apiType).toBe('openai-responses')

    const agent = createAgent({
      providerId: 'custom',
      apiType: 'openai-responses',
      apiKey: 'test-key',
      baseURL: 'http://10.111.32.151:3001/v1',
      model: 'deepseek-v4.1-flash-1214',
    })
    expect(agent.getApiType()).toBe('openai-responses')
  })

  test('unknown provider without base_url throws', () => {
    expect(() => createProvider('testcommany')).toThrow('Unsupported provider')
  })

  test('explicit apiType overrides providerId and baseURL in Agent', () => {
    const agent = createAgent({
      providerId: 'anthropic',
      apiType: 'openai-completions',
      apiKey: 'test-key',
      baseURL: 'https://gateway.example.com/v1',
      model: 'custom-model',
    })
    expect(agent.getApiType()).toBe('openai-completions')
  })

  test('custom provider name with base_url works in Agent', () => {
    const agent = createAgent({
      providerId: 'testcommany',
      apiKey: 'test-key',
      baseURL: 'http://10.111.32.151:3001/v1',
      model: 'deepseek-v4.1-flash-1214',
    })
    expect(agent.getApiType()).toBe('openai-completions')
  })
})
