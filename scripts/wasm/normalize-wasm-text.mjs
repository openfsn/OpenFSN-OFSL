import { readFileSync, writeFileSync } from 'node:fs';
import { extname } from 'node:path';
import { TextDecoder } from 'node:util';

export function normalizeWasmGlueFile(path) {
  if (typeof path !== 'string' || extname(path).toLowerCase() !== '.js') {
    throw new Error('WASM glue 规范化仅支持 JavaScript glue 文件');
  }

  const input = readFileSync(path);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(input);
  } catch (error) {
    throw new Error(`WASM glue 不是有效 UTF-8：${path}`, { cause: error });
  }

  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  // WHY：Emscripten 的 --pre-js 与 js_output 缓存会在 include 注释中写入宿主机路径，
  // 归约路径前缀为文件名可避免产物泄漏工作区绝对路径并保持跨目录确定性（P12）。
  const normalizedText = `${text
    .replace(/\r\n?/gu, '\n')
    .replace(/^(\/\/ (?:end )?include: )([^\n]*[/\\])([^/\\\n]+\.js)$/gmu, '$1$3')
    .replace(/\n*$/u, '')}\n`;
  const output = Buffer.from(normalizedText, 'utf8');
  const changed = !input.equals(output);
  if (changed) writeFileSync(path, output);
  return { changed, bytesBefore: input.length, bytesAfter: output.length };
}
