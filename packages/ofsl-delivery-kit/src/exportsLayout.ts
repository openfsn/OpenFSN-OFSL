// 三槽交付布局辅助：构造四条件 exports、投影包导出映射与重定位 .wasm.js 资产 URL。
import { posix } from 'node:path';
import type {
  FourConditionExport,
  FourConditionExportOptions,
  RelocateWasmUrlsOptions,
  ThreeSlotProjectExportsOptions,
} from './types.js';

/**
 * 为纯净三槽（ts/、js/、types/{default,web}/）构造标准四条件 exports 分支。
 */
export function buildFourConditionExport(
  stem: string,
  options: FourConditionExportOptions = {},
): FourConditionExport {
  const dirs = options.dirs ?? { js: 'js', ts: 'ts' };
  const defaultTypesDir = options.defaultTypesDir ?? 'types/default';
  const webTypesDir = options.webTypesDir ?? 'types/web';
  const includeSrc = options.includeSrc ?? true;
  const cleanStem = stem.replace(/^\.\//, '');

  return {
    'ofsl-web': {
      types: `./${webTypesDir}/${cleanStem}.d.ts`,
      default: `./${dirs.js}/${cleanStem}.js`,
    },
    browser: {
      types: `./${webTypesDir}/${cleanStem}.d.ts`,
      default: `./${dirs.js}/${cleanStem}.js`,
    },
    ...(includeSrc ? { 'openfsn-src': `./${dirs.ts}/${cleanStem}.ts` } : {}),
    default: {
      types: `./${defaultTypesDir}/${cleanStem}.d.ts`,
      default: `./${dirs.js}/${cleanStem}.js`,
    },
  };
}

/**
 * 将原始 exports 映射投影为纯净三槽路径结构。
 */
export function projectPackageExportsForThreeSlot(
  exportsMap: Record<string, unknown>,
  options: ThreeSlotProjectExportsOptions = {},
): Record<string, unknown> {
  const dirs = options.dirs ?? { js: 'js', ts: 'ts', wasm: 'wasm' };
  const wasmDir = dirs.wasm ?? 'wasm';
  const defaultTypesDir = options.defaultTypesDir ?? 'types/default';
  const webTypesDir = options.webTypesDir ?? 'types/web';
  const apiPath = (options.apiPath ?? 'docs/api/base.api.json').replaceAll('\\', '/');

  const transformEntry = (value: unknown): unknown => {
    if (typeof value === 'string') {
      if (!value.startsWith('./')) {
        throw new Error(`Web package export 必须为相对路径：${value}`);
      }
      const path = value.slice(2);
      if (path === 'package.json' || path === apiPath) return value;
      if (path.endsWith('.wasm.js') || path.endsWith('.wasm')) return `./${wasmDir}/${path}`;
      if (path.endsWith('.d.ts')) return `./${defaultTypesDir}/${path}`;
      if (path.endsWith('.js')) return `./${dirs.js}/${path}`;
      if (path.endsWith('.ts')) return `./${dirs.ts}/${path}`;
      throw new Error(`Web package export 无法投影：${value}`);
    }
    if (Array.isArray(value)) return value.map(transformEntry);
    if (!value || typeof value !== 'object') {
      throw new Error('Web package export 结构无效');
    }
    const record = value as Record<string, unknown>;
    const jsLeaf = typeof record.default === 'string'
      ? record.default
      : (typeof record.import === 'string' ? record.import : null);
    const dtsLeaf = typeof record.types === 'string' ? record.types : null;

    if (jsLeaf && jsLeaf.startsWith('./') && jsLeaf.endsWith('.js')
        && dtsLeaf && dtsLeaf.startsWith('./') && dtsLeaf.endsWith('.d.ts')) {
      const normalizedJs = jsLeaf.startsWith('./dist/') ? jsLeaf.slice('./dist/'.length) : jsLeaf.slice(2);
      const normalizedDts = dtsLeaf.startsWith('./dist/') ? dtsLeaf.slice('./dist/'.length) : dtsLeaf.slice(2);
      const jsStem = normalizedJs.slice(0, -'.js'.length);
      const dtsStem = normalizedDts.slice(0, -'.d.ts'.length);
      if (jsStem === dtsStem) {
        const srcLeaf = typeof record['openfsn-src'] === 'string' ? record['openfsn-src'] : null;
        const includeSrc = options.hasSourceFile
          ? options.hasSourceFile(jsStem)
          : Boolean(srcLeaf);
        return buildFourConditionExport(jsStem, {
          dirs: { js: dirs.js, ts: dirs.ts },
          defaultTypesDir,
          webTypesDir,
          includeSrc,
        });
      }
    }

    return Object.fromEntries(Object.entries(record).map(([key, entry]) => [key, transformEntry(entry)]));
  };

  return transformEntry(exportsMap) as Record<string, unknown>;
}

/**
 * 仅重定位 Generator 生成的 `.wasm.js` 资产 URL（兼容 `new URL` 与 `new globalThis.URL`）。
 */
export function relocateWasmUrls(text: string, options: RelocateWasmUrlsOptions): string {
  const { sourcePath, destination, loader, unit, binaryUnit } = options;
  const expectedTarget = `${binaryUnit || unit}.wasm.js`;
  return text.replace(
    /(new (?:globalThis\.)?URL\(\s*)(['"])([^'"\r\n]+\.wasm\.js)\2(\s*,\s*import\.meta\.url\s*\))/gu,
    (_match, start: string, quote: string, original: string, end: string) => {
      const sourceTarget = posix.normalize(posix.join(posix.dirname(sourcePath), original));
      if (sourceTarget !== expectedTarget) {
        throw new Error(`生成 SDK WASM URL 不属于当前单元：${sourcePath} -> ${original}`);
      }
      let target = posix.relative(posix.dirname(destination), loader);
      if (!target.startsWith('.')) target = `./${target}`;
      return `${start}${quote}${target}${quote}${end}`;
    },
  );
}
