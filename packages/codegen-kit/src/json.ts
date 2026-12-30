// JSON 文件读取与解析辅助函数。

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export function loadJsonFile<T = unknown>(filePath: string): T {
  const absolutePath = resolve(String(filePath));
  let text: string;
  try {
    text = readFileSync(absolutePath, 'utf8');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${absolutePath}: JSON file read failed: ${message}`);
  }

  try {
    return JSON.parse(text) as T;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${absolutePath}: JSON parse failed: ${message}`);
  }
}
