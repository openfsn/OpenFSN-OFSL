export function cAbiFunctionBody(glue, cSymbol) {
  const start = glue.indexOf(`ofsn_status_t ${cSymbol}(`);
  if (start === -1) throw new Error(`v2 glue 缺少 ${cSymbol}`);
  const open = glue.indexOf('{', start);
  if (open === -1) throw new Error(`${cSymbol} 缺少函数体`);
  let depth = 0;
  for (let index = open; index < glue.length; index += 1) {
    if (glue[index] === '{') depth += 1;
    if (glue[index] !== '}') continue;
    depth -= 1;
    if (depth === 0) return glue.slice(start, index + 1);
  }
  throw new Error(`${cSymbol} 函数体未闭合`);
}
