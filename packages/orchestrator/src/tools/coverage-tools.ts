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

const BUILD_FILE_RE = /(^|\/)(cmakelists\.txt|makefile|meson\.build|build\.gradle|pom\.xml|setup\.py|pyproject\.toml|package\.json|cargo\.toml|go\.mod|dockerfile)$/i;
const TEST_FILE_RE = /(^|\/)(tests?|__tests__|\.github|ci)(\/|$)|(^|\/)(test_|.*_test\.|.*\.test\.|.*\.spec\.)/i;
const DOC_FILE_RE = /(^|\/)readme(\.[^/]*)?$|(^|\/)(docs?|documentation)(\/|$)|(^|\/)(contributing|changelog|code_of_conduct|security)(\.[^/]*)?$/i;
const EXAMPLE_DIR_RE = /^(examples?|samples?|demos?|pocs?|skills?)\//i;
const APP_DIR_RE = /^(app|apps|tools|cmd|cli|bin|ui|web|frontend)\//i;

function directorySignature(entry: string): string {
  const normalized = normalizePath(entry);
  const withoutTrailing = normalized.endsWith('/') ? normalized.slice(0, -1) : normalized;
  const dir = normalized.endsWith('/') ? withoutTrailing : withoutTrailing.slice(0, Math.max(0, withoutTrailing.lastIndexOf('/')));
  const parts = dir.split('/').filter(Boolean);
  if (parts.length <= 1) return parts[0] ?? '(root)';
  return parts.slice(0, 3).join('/');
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

      const mandatoryChecks = [
        { id: 'docs', label: 'README/文档体系', matcher: (file: string) => DOC_FILE_RE.test(file) },
        { id: 'build', label: '构建与工程配置', matcher: (file: string) => BUILD_FILE_RE.test(file) },
        { id: 'tests-ci', label: '测试与持续集成', matcher: (file: string) => TEST_FILE_RE.test(file) },
        { id: 'examples', label: '示例/扩展/技能包', matcher: (file: string) => EXAMPLE_DIR_RE.test(file) },
        { id: 'apps', label: '应用/CLI/服务/前端入口', matcher: (file: string) => APP_DIR_RE.test(file) },
      ].map(check => {
        const matchedFiles = manifest.files.filter(file => check.matcher(normalizePath(file.path)));
        const matchedPaths = matchedFiles.map(file => file.path);
        const covered = matchedPaths.filter(file => isCovered(file, prefixes));
        const uncovered = matchedPaths.filter(file => !isCovered(file, prefixes));
        return {
          id: check.id,
          label: check.label,
          present: matchedFiles.length > 0,
          covered: matchedFiles.length > 0 && covered.length > 0,
          totalFiles: matchedFiles.length,
          coveredFiles: covered.length,
          sampleUncovered: uncovered.slice(0, 8),
        };
      });

      if (uncoveredSecondDirs.length > 0) {
        mandatoryChecks.push({
          id: 'subsystems',
          label: '二级子系统目录覆盖',
          present: true,
          covered: false,
          totalFiles: uncoveredSecondDirs.reduce((sum, item) => sum + item.files, 0),
          coveredFiles: 0,
          sampleUncovered: uncoveredSecondDirs.slice(0, 8).map(item => item.dir),
        });
      } else {
        mandatoryChecks.push({
          id: 'subsystems',
          label: '二级子系统目录覆盖',
          present: true,
          covered: true,
          totalFiles: secondDirStats.size,
          coveredFiles: [...secondDirStats.values()].filter(stat => stat.covered).length,
          sampleUncovered: [],
        });
      }

      const mandatoryGaps = mandatoryChecks
        .filter(check => check.present && !check.covered)
        .map(check => ({
          id: check.id,
          label: check.label,
          totalFiles: check.totalFiles,
          sampleUncovered: check.sampleUncovered,
        }));

      const splitCandidates = pages
        .map(page => {
          const entries = (page.associatedFiles ?? []).map(normalizePath).filter(Boolean);
          const matchedFiles = allFiles.filter(file => isCovered(file, entries)).length;
          const dirKeys = new Set(entries.map(entry => directorySignature(entry)));
          const reasons: string[] = [];
          if (entries.length > 6) reasons.push(`associatedFiles 有 ${entries.length} 个路径`);
          if (entries.length >= 4 && dirKeys.size >= 4) reasons.push(`关联了 ${dirKeys.size} 个分散目录`);
          if (matchedFiles >= 100) reasons.push(`覆盖 ${matchedFiles} 个文件，范围可能过宽`);
          if (reasons.length === 0) return null;
          return {
            slug: page.slug,
            associatedFiles: page.associatedFiles ?? [],
            matchedFiles,
            distinctDirs: dirKeys.size,
            reasons,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
        .sort((a, b) => b.matchedFiles - a.matchedFiles)
        .slice(0, 12);

      const parseCoverage = symbols?.coverage
        ? {
            parsedFiles: symbols.coverage.parsedFiles,
            totalFiles: symbols.coverage.totalFiles,
            skippedFiles: symbols.coverage.skippedFiles,
            missingParsers: symbols.coverage.missingParsers,
            skippedByLanguage: symbols.coverage.skippedByLanguage,
          }
        : null;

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
      for (const gap of mandatoryGaps) {
        suggestions.push(`强制覆盖项「${gap.label}」存在未覆盖文件（共 ${gap.totalFiles} 个，例如 ${gap.sampleUncovered.slice(0, 3).join(', ') || '-'}），请补充页面或 associatedFiles`);
      }
      if (splitCandidates.length > 0) {
        suggestions.push(`有 ${splitCandidates.length} 个页面覆盖范围可能过宽（见 splitCandidates），建议拆分为更聚焦的子页面`);
      }
      if (parseCoverage && parseCoverage.skippedFiles > 0) {
        suggestions.push(`有 ${parseCoverage.skippedFiles} 个文件未被解析（缺失 parser 或语言不支持），请通过目录树、README/头文件人工确认这些目录没有遗漏`);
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
        mandatoryChecks,
        mandatoryGaps,
        splitCandidates,
        parseCoverage,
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
