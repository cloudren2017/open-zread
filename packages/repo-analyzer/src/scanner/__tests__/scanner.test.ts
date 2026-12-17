import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { mkdtemp, mkdir, writeFile, rm } from 'fs/promises';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { scanFiles } from '../index.js';

describe('scanFiles ignore rules', () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'open-zread-scan-'));

    const fixtures: Record<string, string> = {
      'src/index.ts': 'export const a = 1;\n',
      'build/generated.ts': 'export const b = 2;\n',
      'dist/bundle.ts': 'export const c = 3;\n',
      'generated/schema.ts': 'export const d = 4;\n',
      'vendor/lib.ts': 'export const e = 5;\n',
      '.svn/tmp/leak.ts': 'export const f = 6;\n',
      '.gitignore': 'dist/\n',
      '.svnignore': 'generated/\n',
      '.open-zread-ignore': 'vendor/\n',
    };

    for (const [relativePath, content] of Object.entries(fixtures)) {
      const fullPath = join(root, relativePath);
      await mkdir(dirname(fullPath), { recursive: true });
      await writeFile(fullPath, content);
    }
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test('applies built-in rules and .gitignore/.svnignore/.open-zread-ignore', async () => {
    const manifest = await scanFiles(root);

    expect(manifest.files.map(file => file.path)).toEqual(['src/index.ts']);
    expect(manifest.totalFiles).toBe(1);
  });
});
