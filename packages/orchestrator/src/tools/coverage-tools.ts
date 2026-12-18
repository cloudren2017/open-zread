import type { ToolDefinition, ToolInputParams, ToolContext, ToolResult } from '@open-zread/agent-sdk';
import { loadCachedManifest, loadCachedSymbols, loadWikiBlueprint } from '@open-zread/utils';
import { buildCoreSignatures } from '@open-zread/repo-analyzer';
import type { WikiPage } from '@open-zread/types';

function normalizePath(value: string): string {
  return value.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
}

function isCovered(filePath: string, prefixes: string[]): boolean {
  const normalized = normalizePath(filePath);
  return prefixes.some(prefix => {
    const normalizedPrefix = normalizePath(prefix);
    return normalizedPrefix.length > 0 &&
      (normalized === normalizedPrefix || normalized.startsWith(`${normalizedPrefix}/`));
  });
}

export const AuditCoverageTool: ToolDefinition = {
  name: 'audit_coverage',
  description: '审计 wiki 蓝图对代码库的覆盖情况：返回未关联到任何页面的顶层/二级目录、未覆盖的高引用核心文件、未覆盖的大文件与覆盖统计。生成/修改蓝图后必须调用。',
  inputSchema: {
    type: 'object',
    properties: {
      pages: {
        type: 'array',
        description: '待审计的页面列表（可选；省略时读取 .open-zread/wiki/wiki.json）',
        items: {
          type: 'object',
          properties: {
            slug: { type: 'string' },
            associatedFiles: { type: 'array', items: { type: 'string' } },
          },
        },
      },
      threshold: {
        type: 'number',
        description: '核心文件引用阈值（默认 5）',
      },
    },
    required: [],
  },
  isReadOnly: () => true,
  isConcurrencySafe: () => true,
  isEnabled: () => true,
  async prompt() {
    return 'Audit blueprint coverage against cached manifest and symbol map.';
  },
  async call(input: ToolInputParams, _context: ToolContext): Promise<ToolResult> {
    try {
      const [manifest, symbols] = await Promise.all([
        loadCachedManifest(),
        loadCachedSymbols(),
      ]);

      if (!manifest || manifest.files.length === 0) {
        return {
          type: 'tool_result',
          tool_use_id: '',
          content: '缓存 manifest 不存在或为空，无法执行覆盖审计',
          is_error: true,
        };
      }

      let pages: WikiPage[];
      if (Array.isArray(input.pages)) {
        pages = input.pages as unknown as WikiPage[];
      } else {
        const blueprint = await loadWikiBlueprint();
        pages = blueprint.pages;
      }

      const prefixes = pages.flatMap(page => page.associatedFiles ?? []);
      const allFiles = manifest.files.map(file => file.path);
      const coveredFiles = allFiles.filter(file => isCovered(file, prefixes));
      const uncoveredFiles = allFiles.filter(file => !isCovered(file, prefixes));

      const topDirStats = new Map<string, { total: number; covered: number }>();
      const secondDirStats = new Map<string, { total: number; covered: boolean }>();

      for (const file of manifest.files) {
        const normalized = file.path.replace(/\\/g, '/');
        const parts = normalized.split('/');
        const covered = isCovered(normalized, prefixes);

        if (parts.length > 1) {
          const topDir = parts[0];
          const top = topDirStats.get(topDir) ?? { total: 0, covered: 0 };
          top.total++;
          if (covered) top.covered++;
          topDirStats.set(topDir, top);

          const secondDir = `${parts[0]}/${parts[1]}/`;
          const second = secondDirStats.get(secondDir) ?? { total: 0, covered: false };
          second.total++;
          if (covered) second.covered = true;
          secondDirStats.set(secondDir, second);
        }
      }

      const uncoveredTopDirs = [...topDirStats.entries()]
        .filter(([, stat]) => stat.covered === 0)
        .map(([dir, stat]) => ({ dir, files: stat.total }))
        .sort((a, b) => b.files - a.files);

      const topLevelCoverage = [...topDirStats.entries()]
        .map(([dir, stat]) => ({ dir, files: stat.total, covered: stat.covered }))
        .sort((a, b) => b.files - a.files);

      const uncoveredSecondDirs = [...secondDirStats.entries()]
        .filter(([, stat]) => !stat.covered && stat.total >= 3)
        .map(([dir, stat]) => ({ dir, files: stat.total }))
        .sort((a, b) => b.files - a.files)
        .slice(0, 20);

      const threshold = typeof input.threshold === 'number' ? input.threshold : 5;
      const coreFiles = buildCoreSignatures(symbols ?? { symbols: [], loadedParsers: [] }, threshold).files;
      const uncoveredCoreFiles = coreFiles.filter(file => !isCovered(file, prefixes)).slice(0, 25);

      const uncoveredLargeFiles = manifest.files
        .filter(file => !isCovered(file.path, prefixes))
        .sort((a, b) => b.size - a.size)
        .slice(0, 10)
        .map(file => ({ path: file.path, size: file.size }));

      const suggestions: string[] = [];
      for (const item of uncoveredTopDirs.slice(0, 8)) {
        suggestions.push(`顶层目录 ${item.dir}/ 未被任何页面覆盖（${item.files} 个文件），请判断是否需要新增页面或补充到已有页面的 associatedFiles`);
      }
      if (uncoveredCoreFiles.length > 0) {
        suggestions.push(`有 ${uncoveredCoreFiles.length} 个高引用核心文件未关联到任何页面，请补充覆盖`);
      }
      if (uncoveredSecondDirs.length > 0) {
        suggestions.push(`有 ${uncoveredSecondDirs.length} 个二级目录（>=3 文件）未覆盖，请检查是否遗漏子系统`);
      }

      const report = {
        totalFiles: allFiles.length,
        coveredFiles: coveredFiles.length,
        uncoveredFiles: uncoveredFiles.length,
        coverageRatio: allFiles.length > 0 ? Number((coveredFiles.length / allFiles.length).toFixed(3)) : 0,
        topLevelCoverage,
        uncoveredTopDirs,
        uncoveredSecondDirs,
        uncoveredCoreFiles,
        uncoveredLargeFiles,
        suggestions,
      };

      return {
        type: 'tool_result',
        tool_use_id: '',
        content: JSON.stringify(report, null, 2),
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        type: 'tool_result',
        tool_use_id: '',
        content: `覆盖审计失败: ${message}`,
        is_error: true,
      };
    }
  },
};
