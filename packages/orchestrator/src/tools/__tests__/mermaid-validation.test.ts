import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { mkdtemp, readFile, rm } from 'fs/promises';
import { existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { extractMermaidBlocks, validateMermaidSyntax } from '../mermaid-validator.js';
import { WritePageTool } from '../page-tools.js';

const SLOW = 30000;

describe('mermaid validation', () => {
  test('extractMermaidBlocks reports the line where code starts', () => {
    const markdown = '# Title\n\n```mermaid\nflowchart TD\n  A --> B\n```\n';
    const blocks = extractMermaidBlocks(markdown);

    expect(blocks).toHaveLength(1);
    expect(blocks[0].startLine).toBe(4);
  });

  test('accepts valid flowchart, sequence and class diagrams', async () => {
    const markdown = [
      '```mermaid',
      'flowchart TD',
      '  A["开始"] --> B["结束"]',
      '```',
      '```mermaid',
      'sequenceDiagram',
      '  A->>B: hello',
      '```',
      '```mermaid',
      'classDiagram',
      '  class Animal { +String name }',
      '```',
    ].join('\n');

    const result = await validateMermaidSyntax(markdown);
    expect(result.issues).toEqual([]);
  }, SLOW);

  test('rejects unquoted parentheses and reports the page line', async () => {
    const markdown = 'intro\n```mermaid\ngraph LR\n  A[O(n) 说明] --> B\n```\n';

    const result = await validateMermaidSyntax(markdown);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0].block).toBe(1);
    expect(result.issues[0].line).toBe(3);
    expect(result.issues[0].message).toContain('Parse error');
  }, SLOW);

  test('reports the failing block index for multiple blocks', async () => {
    const markdown = [
      '```mermaid',
      'flowchart TD',
      '  A["ok"] --> B["ok"]',
      '```',
      '```mermaid',
      'flowchart TD',
      '  A[bad --> B[bad]',
      '```',
    ].join('\n');

    const result = await validateMermaidSyntax(markdown);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0].block).toBe(2);
  }, SLOW);
});

describe('WritePageTool mermaid guard', () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'open-zread-page-'));
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test('does not write a page containing invalid mermaid', async () => {
    const result = await WritePageTool.call(
      {
        slug: 'bad-page',
        file: 'bad-page.md',
        section: 'test',
        content: '```mermaid\nsequenceDiagram\n  A->>: hello\n```\n',
      },
      { cwd: root },
    );

    expect(result.is_error).toBe(true);
    expect(String(result.content)).toContain('Mermaid validation failed');
    expect(existsSync(join(root, '.open-zread/wiki/test/bad-page.md'))).toBe(false);
  }, SLOW);

  test('writes a page containing valid mermaid', async () => {
    const result = await WritePageTool.call(
      {
        slug: 'good-page',
        file: 'good-page.md',
        section: 'test',
        title: 'Good Page',
        content: [
          '# Good Page',
          '',
          '本页用于验证写入工具会正常保存包含合法 Mermaid 图表的页面内容。这里是页面定位说明，用于满足内容校验对正文篇幅与定位段的要求。',
          '',
          '## 示例图表',
          '',
          '```mermaid',
          'flowchart TD',
          '  A["开始"] --> B["结束"]',
          '```',
          '',
          '## 补充说明',
          '',
          '页面正文需要足够完整，才能通过写入前的篇幅校验；以下内容仅用于填充测试文本，不涉及具体业务逻辑。'.repeat(12),
        ].join('\n'),
      },
      { cwd: root },
    );

    expect(result.is_error).toBe(false);
    const file = join(root, '.open-zread/wiki/test/good-page.md');
    expect(existsSync(file)).toBe(true);
    expect(await readFile(file, 'utf-8')).toContain('```mermaid');
  }, SLOW);
});
