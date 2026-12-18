/**
 * Reference Counter - Count file references from import/include statements
 * Optimized O(n) algorithm using Map for file path indexing
 */

import { posix } from 'path';
import type { SymbolManifest } from '@open-zread/types';

export function countReferences(symbols: SymbolManifest): Record<string, number> {
  const referenceMap: Record<string, number> = {};
  const originalPathByNormalized = new Map<string, string>();
  const filesByBasename = new Map<string, string[]>();

  for (const symbol of symbols.symbols) {
    const normalized = normalizePath(symbol.file);
    referenceMap[symbol.file] = 0;
    originalPathByNormalized.set(normalized, symbol.file);

    const basename = stripExtension(posix.basename(normalized));
    const list = filesByBasename.get(basename) || [];
    list.push(normalized);
    filesByBasename.set(basename, list);
  }

  for (const symbol of symbols.symbols) {
    const fromFile = normalizePath(symbol.file);

    for (const importStatement of symbol.imports) {
      const importPath = extractImportPath(importStatement);
      if (!importPath) continue;

      const target = resolveTarget(fromFile, importPath, filesByBasename);
      if (!target || target === fromFile) continue;

      const originalPath = originalPathByNormalized.get(target);
      if (originalPath) {
        referenceMap[originalPath]++;
      }
    }
  }

  return referenceMap;
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, '/');
}

function stripExtension(fileName: string): string {
  const dotIndex = fileName.lastIndexOf('.');
  return dotIndex > 0 ? fileName.slice(0, dotIndex) : fileName;
}

function resolveTarget(
  fromFile: string,
  rawImportPath: string,
  filesByBasename: Map<string, string[]>
): string | null {
  const importPath = rawImportPath.trim().replace(/^['"]|['"]$/g, '');
  if (!importPath) return null;

  const cleaned = normalizePath(importPath).replace(/^\.\//, '');
  const importBasename = posix.basename(cleaned);
  const importName = stripExtension(importBasename);
  const candidates = filesByBasename.get(importName) || [];
  if (candidates.length === 0) return null;

  // Prefer exact suffix match when the import carries a path or extension (e.g. #include "llama.h").
  const suffixMatches = candidates.filter(candidate =>
    candidate === cleaned || candidate.endsWith(`/${cleaned}`)
  );
  if (suffixMatches.length === 1) return suffixMatches[0];

  // Resolve relative imports against the importing file directory.
  if (cleaned.startsWith('.')) {
    const resolved = posix.normalize(posix.join(posix.dirname(fromFile), cleaned));
    const relativeMatches = candidates.filter(candidate => stripExtension(candidate) === resolved);
    if (relativeMatches.length === 1) return relativeMatches[0];
  }

  if (candidates.length === 1) return candidates[0];
  return null;
}

function extractImportPath(importStatement: string): string | null {
  const patterns: RegExp[] = [
    /from\s+['"]([^'"]+)['"]/,
    /import\s+['"]([^'"]+)['"]/,
    /#\s*include\s+[<"]([^">]+)[">]/,
    /from\s+(\.[A-Za-z0-9_.]+)\s+import/,
    /from\s+([A-Za-z_][A-Za-z0-9_.]*)\s+import/,
    /import\s+([A-Za-z_][A-Za-z0-9_.]*)/,
  ];

  for (const pattern of patterns) {
    const match = importStatement.match(pattern);
    if (match) return match[1];
  }

  return null;
}
