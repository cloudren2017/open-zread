/**
 * Symbol Manifest Types
 *
 * Parser output - extracted symbols from source files
 */

/**
 * ParseCoverage - 解析覆盖率统计
 */
export interface ParseCoverage {
  totalFiles: number;
  parsedFiles: number;
  skippedFiles: number;
  missingParsers: string[];
  skippedByLanguage: Record<string, number>;
  failedFiles: string[];
}

/**
 * SymbolManifest - Parser output
 */
export interface SymbolManifest {
  symbols: Array<{
    file: string;
    exports: string[];
    functions: Array<{ name: string; signature: string }>;
    imports: string[];
    docstrings: string[];
  }>;
  loadedParsers: string[];
  coverage?: ParseCoverage;
}

/**
 * SymbolInfo - Single file symbols
 */
export interface SymbolInfo {
  file: string;
  exports: string[];
  functions: Array<{ name: string; signature: string }>;
  imports: string[];
  docstrings: string[];
}