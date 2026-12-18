/**
 * 三层 Repo Map Tools - 分层递进的项目上下文工具
 *
 * Layer 1: get_directory_tree - 纯目录结构
 * Layer 2: get_core_signatures - 核心文件签名
 * Layer 3: get_module_details - 模块完整详情
 */

import type { ToolDefinition, ToolInputParams, ToolContext, ToolResult } from '@open-zread/agent-sdk';
import { loadCachedManifest, loadCachedSymbols } from '@open-zread/utils';
import { buildDirectoryTreeOnly, buildCoreSignatures, buildModuleDetails } from '@open-zread/repo-analyzer';

const MAX_TOOL_CONTENT_CHARS = 24000;

function clampToolContent(content: string, hint: string): string {
  if (content.length <= MAX_TOOL_CONTENT_CHARS) return content;
  const omitted = content.length - MAX_TOOL_CONTENT_CHARS;
  return `${content.slice(0, MAX_TOOL_CONTENT_CHARS)}\n\n... [output truncated: ${omitted} chars omitted; ${hint}]`;
}

/**
 * Layer 1: Get Directory Tree Tool
 *
 * 生成纯目录结构树，不含符号信息。
 * Token 消耗极低，用于 AI 建立全局模块框架。
 */
export const GetDirectoryTreeTool: ToolDefinition = {
  name: 'get_directory_tree',
  description: '获取项目目录树（纯结构，无符号）。Token 消耗极低（约 200-500），用于建立全局模块框架。需要先运行 CLI 生成缓存。',
  inputSchema: {
    type: 'object',
    properties: {},
    required: [],
  },
  isReadOnly: () => true,
  isConcurrencySafe: () => true,
  isEnabled: () => true,
  async prompt() {
    return 'Get project directory tree structure.';
  },
  async call(_input: ToolInputParams, _context: ToolContext): Promise<ToolResult> {
    try {
      const [symbols, manifest] = await Promise.all([
        loadCachedSymbols(),
        loadCachedManifest(),
      ]);

      if (!symbols || symbols.symbols.length === 0) {
        return {
          type: 'tool_result',
          tool_use_id: '',
          content: '缓存不存在或为空。请先运行 CLI：bun run dev',
        };
      }

      const manifestFiles = manifest?.files.map(file => file.path) ?? [];
      const output = buildDirectoryTreeOnly(symbols, manifestFiles);
      const coverageLines: string[] = [];

      if (symbols.coverage) {
        const { totalFiles, parsedFiles, skippedFiles, missingParsers, skippedByLanguage } = symbols.coverage;
        coverageLines.push(
          '',
          `[Parse Coverage] parsed ${parsedFiles}/${totalFiles} files; skipped ${skippedFiles} files.`
        );
        const skippedList = Object.entries(skippedByLanguage)
          .map(([language, count]) => `${language}=${count}`)
          .join(', ');
        if (skippedList) {
          coverageLines.push(`[Parse Coverage] skipped by language: ${skippedList}`);
        }
        if (missingParsers.length > 0) {
          coverageLines.push(`[Parse Coverage] missing parsers: ${missingParsers.join(', ')}`);
        }
      }

      return {
        type: 'tool_result',
        tool_use_id: '',
        content: output.content + coverageLines.join('\n')
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      return {
        type: 'tool_result',
        tool_use_id: '',
        content: `生成目录树失败: ${message}`,
        is_error: true,
      };
    }
  },
};

/**
 * Layer 2: Get Core Signatures Tool
 *
 * 生成核心文件签名（Ref >= threshold）。
 * 仅包含高引用文件的导出声明与关键函数签名。
 * 用于 AI 理解核心 API 边界。
 */
export const GetCoreSignaturesTool: ToolDefinition = {
  name: 'get_core_signatures',
  description: '获取核心文件签名（高引用文件，Ref >= 5）。显示导出声明与关键函数签名（不含函数体，超额截断），用于理解核心 API 边界。需要先运行 CLI 生成缓存。',
  inputSchema: {
    type: 'object',
    properties: {
      threshold: {
        type: 'number',
        description: '引用阈值（默认 5，文件被引用次数 >= threshold 才会显示）',
      },
    },
    required: [],
  },
  isReadOnly: () => true,
  isConcurrencySafe: () => true,
  isEnabled: () => true,
  async prompt() {
    return 'Get core file signatures.';
  },
  async call(input: ToolInputParams, _context: ToolContext): Promise<ToolResult> {
    try {
      const symbols = await loadCachedSymbols();

      if (!symbols || symbols.symbols.length === 0) {
        return {
          type: 'tool_result',
          tool_use_id: '',
          content: '缓存不存在或为空。请先运行 CLI：bun run dev',
        };
      }

      const threshold = (input.threshold as number | undefined) ?? 5;
      const output = buildCoreSignatures(symbols, threshold);

      return {
        type: 'tool_result',
        tool_use_id: '',
        content: JSON.stringify({
          coreSignatures: clampToolContent(
            output.content,
            'use get_module_details on specific subdirectories for full symbols'
          ),
          coreFiles: output.files.slice(0, 60),
          threshold: output.threshold,
          coreFileCount: output.files.length,
        }, null, 2),
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      return {
        type: 'tool_result',
        tool_use_id: '',
        content: `生成核心签名失败: ${message}`,
        is_error: true,
      };
    }
  },
};

/**
 * Layer 3: Get Module Details Tool
 *
 * 生成指定模块的完整 Repo Map。
 * 包含所有符号（exports + functions + docstrings）。
 * 用于 AI 深入分析某个模块。
 */
export const GetModuleDetailsTool: ToolDefinition = {
  name: 'get_module_details',
  description: '获取指定模块的完整详情（所有符号、引用计数）。用于深入分析某个模块的实现。需要先运行 CLI 生成缓存。',
  inputSchema: {
    type: 'object',
    properties: {
      modulePath: {
        type: 'string',
        description: '模块路径（如 packages/auth/src/ 或 packages/core/src/agent/）',
      },
    },
    required: ['modulePath'],
  },
  isReadOnly: () => true,
  isConcurrencySafe: () => true,
  isEnabled: () => true,
  async prompt() {
    return 'Get detailed module repo map.';
  },
  async call(input: ToolInputParams, _context: ToolContext): Promise<ToolResult> {
    try {
      const modulePath = input.modulePath as string;
      const symbols = await loadCachedSymbols();

      if (!symbols || symbols.symbols.length === 0) {
        return {
          type: 'tool_result',
          tool_use_id: '',
          content: '缓存不存在或为空。请先运行 CLI：bun run dev',
        };
      }

      const output = buildModuleDetails(symbols, modulePath);

      if (output.fileCount === 0) {
        return {
          type: 'tool_result',
          tool_use_id: '',
          content: `模块未找到: ${modulePath}\n请检查路径是否正确（以 / 结尾）`,
          is_error: true,
        };
      }

      return {
        type: 'tool_result',
        tool_use_id: '',
        content: clampToolContent(
          output.content,
          'use a narrower modulePath (specific subdirectory shown above) or get_core_signatures'
        )
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      return {
        type: 'tool_result',
        tool_use_id: '',
        content: `生成模块详情失败: ${message}`,
        is_error: true,
      };
    }
  },
};