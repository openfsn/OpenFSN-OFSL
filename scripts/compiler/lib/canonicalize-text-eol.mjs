export function canonicalizeTextEol(text) {
  // 在解析与哈希前消除宿主检出策略造成的 CRLF/CR 字节差异。
  return text.replace(/\r\n?/g, '\n');
}
