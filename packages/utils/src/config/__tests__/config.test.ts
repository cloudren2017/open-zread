import { describe, test, expect } from 'bun:test';
import { validateConfig } from '../index.js';

const baseConfig = {
  language: 'en',
  doc_language: 'en',
  llm: { provider: null, model: null, api_key: null, base_url: null },
  concurrency: { max_concurrent: 1, max_retries: 0 },
};

describe('validateConfig scan section', () => {
  test('keeps scan.exclude so TUI save does not drop it', () => {
    const config = validateConfig({
      ...baseConfig,
      scan: { exclude: ['obj/', 'Debug/', 42, '  '] },
    });

    expect(config.scan).toEqual({ exclude: ['obj/', 'Debug/'] });
  });

  test('omits scan when not configured', () => {
    expect(validateConfig(baseConfig).scan).toBeUndefined();
  });
});

describe('validateConfig llm fallback/api_type section', () => {
  test('keeps and normalizes fallback_models so TUI save does not drop them', () => {
    const config = validateConfig({
      ...baseConfig,
      llm: {
        ...baseConfig.llm,
        model: 'primary-model',
        fallback_models: [' backup-a ', 'backup-b', '', 42, 'backup-a', 'primary-model'],
      },
    });

    expect(config.llm.fallback_models).toEqual(['backup-a', 'backup-b']);
  });

  test('omits fallback_models when none remain after normalization', () => {
    const config = validateConfig({
      ...baseConfig,
      llm: {
        ...baseConfig.llm,
        model: 'primary-model',
        fallback_models: [' primary-model ', '', 42],
      },
    });

    expect(config.llm.fallback_models).toBeUndefined();
  });

  test('keeps valid api_type and drops invalid values', () => {
    const valid = validateConfig({
      ...baseConfig,
      llm: { ...baseConfig.llm, api_type: 'openai-completions' },
    });
    expect(valid.llm.api_type).toBe('openai-completions');

    const responses = validateConfig({
      ...baseConfig,
      llm: { ...baseConfig.llm, api_type: 'openai-responses' },
    });
    expect(responses.llm.api_type).toBe('openai-responses');

    const invalid = validateConfig({
      ...baseConfig,
      llm: { ...baseConfig.llm, api_type: 'grpc' },
    });
    expect(invalid.llm.api_type).toBeUndefined();
  });

  test('omits new llm fields when not configured', () => {
    const config = validateConfig(baseConfig);
    expect(config.llm.fallback_models).toBeUndefined();
    expect(config.llm.api_type).toBeUndefined();
    expect(config.llm.context_window).toBeUndefined();
    expect(config.llm.max_output_tokens).toBeUndefined();
    expect(config.llm.effort).toBeUndefined();
    expect(config.llm.enable_thinking).toBeUndefined();
  });
});

describe('validateConfig llm token limits and effort section', () => {
  test('normalizes context_window and clamps to 1M', () => {
    const valid = validateConfig({
      ...baseConfig,
      llm: { ...baseConfig.llm, context_window: 262144.9 },
    });
    expect(valid.llm.context_window).toBe(262144);

    const clamped = validateConfig({
      ...baseConfig,
      llm: { ...baseConfig.llm, context_window: 9_000_000 },
    });
    expect(clamped.llm.context_window).toBe(1_000_000);

    const invalid = validateConfig({
      ...baseConfig,
      llm: { ...baseConfig.llm, context_window: -1 },
    });
    expect(invalid.llm.context_window).toBeUndefined();
  });

  test('normalizes max_output_tokens and clamps to 32K', () => {
    const valid = validateConfig({
      ...baseConfig,
      llm: { ...baseConfig.llm, max_output_tokens: 4096.7 },
    });
    expect(valid.llm.max_output_tokens).toBe(4096);

    const clamped = validateConfig({
      ...baseConfig,
      llm: { ...baseConfig.llm, max_output_tokens: 100_000 },
    });
    expect(clamped.llm.max_output_tokens).toBe(32_768);

    const invalid = validateConfig({
      ...baseConfig,
      llm: { ...baseConfig.llm, max_output_tokens: '32768' },
    });
    expect(invalid.llm.max_output_tokens).toBeUndefined();
  });

  test('accepts effort low/medium/high/max (normalized) and drops invalid values', () => {
    for (const effort of ['low', 'medium', 'high', 'max'] as const) {
      const config = validateConfig({
        ...baseConfig,
        llm: { ...baseConfig.llm, effort },
      });
      expect(config.llm.effort).toBe(effort);
    }

    const normalized = validateConfig({
      ...baseConfig,
      llm: { ...baseConfig.llm, effort: ' HIGH ' },
    });
    expect(normalized.llm.effort).toBe('high');

    const invalid = validateConfig({
      ...baseConfig,
      llm: { ...baseConfig.llm, effort: 'ultra' },
    });
    expect(invalid.llm.effort).toBeUndefined();
  });

  test('keeps boolean enable_thinking and drops invalid values', () => {
    expect(validateConfig({
      ...baseConfig,
      llm: { ...baseConfig.llm, enable_thinking: true },
    }).llm.enable_thinking).toBe(true);

    expect(validateConfig({
      ...baseConfig,
      llm: { ...baseConfig.llm, enable_thinking: false },
    }).llm.enable_thinking).toBe(false);

    expect(validateConfig({
      ...baseConfig,
      llm: { ...baseConfig.llm, enable_thinking: 'true' },
    }).llm.enable_thinking).toBeUndefined();
  });
});
