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
  });
});
