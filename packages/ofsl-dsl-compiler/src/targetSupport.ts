// 类级 JSDoc 提取器与 6 维 @ofsl.target_support 注解解析器：仅读取默认抽象类紧邻前置注释块。
import ts from 'typescript';
import { TARGET_SUPPORT_PLATFORMS, type TargetSupport, type TargetSupportPlatform } from './types.js';

const REASON_KEY_BY_PLATFORM: Record<TargetSupportPlatform, keyof TargetSupport> = {
  windows: 'windowsReason',
  linux: 'linuxReason',
  macos: 'macosReason',
  web: 'webReason',
  android: 'androidReason',
  ios: 'iosReason',
};

/**
 * 仅提取 export default abstract class 紧邻的最后一段 JSDoc 注释文本，
 * 避免顶部文件头注释或无关注释块污染服务级标签解析。
 */
export function getClassDocText(node: ts.Node | undefined, sourceFile: ts.SourceFile | undefined): string {
  if (!node || !sourceFile) {
    return '';
  }
  const sourceText = sourceFile.text;
  const ranges = ts.getLeadingCommentRanges(sourceText, node.getFullStart()) ?? [];
  if (ranges.length === 0) {
    return '';
  }
  const lastRange = ranges[ranges.length - 1];
  if (lastRange.kind !== ts.SyntaxKind.MultiLineCommentTrivia) {
    return '';
  }
  const text = sourceText.slice(lastRange.pos, lastRange.end);
  return text.startsWith('/**') && text.length >= 5 ? text : '';
}

/**
 * 解析单个服务或方法上的 6 维 @ofsl.target_support 注解，语义值域与长度约束留给 VerifyIRPass 单次校验。
 */
export function parseTargetSupportTags(
  values: readonly string[],
  sourcePath: string,
  scopeLabel: string,
  failures: string[],
): TargetSupport | undefined {
  if (values.length === 0) return undefined;
  if (values.length > 1) {
    failures.push(`${sourcePath}: ${scopeLabel} @ofsl.target_support must appear at most once`);
    return undefined;
  }
  const raw = values[0].trim();
  let index = 0;
  const modes = new Map<TargetSupportPlatform, string>();
  const reasons = new Map<TargetSupportPlatform, string>();

  while (index < raw.length) {
    while (index < raw.length && /\s/.test(raw[index])) index += 1;
    if (index >= raw.length) break;
    const rest = raw.slice(index);

    const reasonHeader = /^(windows|linux|macos|web|android|ios)_reason="/.exec(rest);
    if (reasonHeader) {
      const platform = reasonHeader[1] as TargetSupportPlatform;
      const fieldName = `${platform}_reason`;
      if (reasons.has(platform)) {
        failures.push(`${sourcePath}: ${scopeLabel} @ofsl.target_support duplicate ${fieldName} field`);
        return undefined;
      }
      const parsed = readQuotedReason(rest, reasonHeader[0].length, fieldName, sourcePath, scopeLabel, failures);
      if (!parsed) return undefined;
      reasons.set(platform, parsed.reason);
      index += parsed.consumed;
      continue;
    }

    const modeMatch = /^(windows|linux|macos|web|android|ios)=([^\s"]+)/.exec(rest);
    if (modeMatch) {
      const platform = modeMatch[1] as TargetSupportPlatform;
      if (modes.has(platform)) {
        failures.push(`${sourcePath}: ${scopeLabel} @ofsl.target_support duplicate ${platform} field`);
        return undefined;
      }
      modes.set(platform, modeMatch[2]);
      index += modeMatch[0].length;
      continue;
    }

    failures.push(`${sourcePath}: ${scopeLabel} @ofsl.target_support invalid token near ${rest}`);
    return undefined;
  }

  const web = modes.get('web');
  if (web === undefined) {
    failures.push(`${sourcePath}: ${scopeLabel} @ofsl.target_support requires web=<supported|degraded|gateway|unsupported>`);
    return undefined;
  }

  const result: TargetSupport = { web };
  const mutable = result as unknown as Record<string, string>;
  for (const platform of TARGET_SUPPORT_PLATFORMS) {
    if (platform !== 'web') {
      const modeValue = modes.get(platform);
      if (modeValue !== undefined) {
        mutable[platform] = modeValue;
      }
    }
    const reasonValue = reasons.get(platform);
    if (reasonValue !== undefined) {
      const reasonKey = REASON_KEY_BY_PLATFORM[platform];
      mutable[reasonKey] = reasonValue;
    }
  }
  return result;
}

/**
 * 从 JSDoc 注释块文本中提取所有指定标签名（如 `@ofsl.target_support`）的值列表。
 */
export function extractJsDocTagValues(docText: string, tagName: string): string[] {
  if (!docText) return [];
  const normalizedTag = tagName.startsWith('@') ? tagName.slice(1) : tagName;
  const cleanedLines = docText
    .replace(/^\/\*\*/, '')
    .replace(/\*\/$/, '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\*?\s?/, ''));

  const values: string[] = [];
  const tagPrefix = `@${normalizedTag}`;
  for (let i = 0; i < cleanedLines.length; i += 1) {
    const line = cleanedLines[i].trim();
    if (!line.startsWith(tagPrefix)) continue;
    const remainder = line.slice(tagPrefix.length);
    if (remainder.length > 0 && !/^\s/.test(remainder)) continue;
    values.push(remainder.trim());
  }
  return values;
}

function readQuotedReason(
  rest: string,
  prefixLength: number,
  fieldName: string,
  sourcePath: string,
  scopeLabel: string,
  failures: string[],
): { reason: string; consumed: number } | null {
  let cursor = prefixLength;
  let reason = '';
  let closed = false;
  while (cursor < rest.length) {
    const ch = rest[cursor];
    if (ch === '\\') {
      if (cursor + 1 >= rest.length) {
        failures.push(`${sourcePath}: ${scopeLabel} @ofsl.target_support unterminated escape in ${fieldName}`);
        return null;
      }
      const next = rest[cursor + 1];
      if (next !== '"' && next !== '\\') {
        failures.push(`${sourcePath}: ${scopeLabel} @ofsl.target_support unsupported escape \\${next} in ${fieldName}`);
        return null;
      }
      reason += next;
      cursor += 2;
      continue;
    }
    if (ch === '"') {
      closed = true;
      cursor += 1;
      break;
    }
    reason += ch;
    cursor += 1;
  }
  if (!closed || (cursor < rest.length && !/\s/.test(rest[cursor]))) {
    failures.push(`${sourcePath}: ${scopeLabel} @ofsl.target_support malformed ${fieldName} quote`);
    return null;
  }
  return { reason, consumed: cursor };
}
