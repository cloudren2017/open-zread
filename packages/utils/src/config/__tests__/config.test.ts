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
