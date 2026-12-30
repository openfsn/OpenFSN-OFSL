// Config matrix 大边界输入只从 core.json 中的小型 descriptor 确定性生成。
const encoder = new TextEncoder();

export function materializeConfigInput({ method, step, rawInput }) {
  const fixture = step?.fixture;
  if (!fixture) return rawInput;
  if (fixture.kind === 'path') {
    if (method !== 'has') throw new Error('Config path fixture 只能用于 has');
    return { ...rawInput, args: { ...rawInput.args, path: 'x'.repeat(fixture.pathBytes) } };
  }
  if (fixture.kind === 'path-source') {
    if (method !== 'replace') throw new Error('Config path-source fixture 只能用于 replace');
    const key = 'x'.repeat(fixture.pathBytes);
    const source = { name: 'path-source', data: encode(`{"${key}":"value"}`) };
    return withSources(rawInput, [source]);
  }
  if (fixture.kind === 'dot-path-depth') {
    if (method !== 'has') throw new Error('Config dot-path-depth fixture 只能用于 has');
    return { ...rawInput, args: { ...rawInput.args, path: Array(fixture.segments).fill('x').join('.') } };
  }
  if (method !== 'replace') throw new Error(`Config ${fixture.kind} fixture 只能用于 replace`);

  switch (fixture.kind) {
    case 'payload-sources':
      return withSources(rawInput, fixture.sourceNames.map((name) => ({
        name,
        data: payloadJson(fixture.sourceBytes),
      })));
    case 'aggregate-overflow':
      return withSources(rawInput, [
        ...fixture.sourceNames.map((name) => ({ name, data: payloadJson(fixture.sourceBytes) })),
        { name: fixture.extraSourceName, data: encode('{}') },
      ]);
    case 'empty-objects':
      return withSources(rawInput, Array.from({ length: fixture.sourceCount }, (_, index) => ({
        name: `source${index}`,
        data: encode('{}'),
      })));
    case 'node-sources':
      return withSources(rawInput, [
        ...fixture.sourceNames.map((name) => ({ name, data: nodeJson(fixture.nodesEach) })),
        ...(fixture.extraSourceName ? [{ name: fixture.extraSourceName, data: encode('{}') }] : []),
      ]);
    case 'depth-source':
      return withSources(rawInput, [{ name: 'depth-source', data: depthJson(fixture.containerDepth) }]);
    case 'source-name-bytes':
      return withSources(rawInput, [{
        name: fixture.encoding === 'three-byte' ? '汉'.repeat(fixture.codePoints) : 'x'.repeat(fixture.nameBytes),
        data: encode('{}'),
      }]);
    default:
      throw new Error(`未知 Config input fixture: ${fixture.kind}`);
  }
}

export { materializeConfigInput as materializeInput };

function withSources(rawInput, sources) {
  const args = rawInput.args;
  return {
    ...rawInput,
    args: {
      ...args,
      request: { ...args.request, sources },
    },
  };
}

function payloadJson(sourceBytes) {
  if (!Number.isSafeInteger(sourceBytes) || sourceBytes < 14) {
    throw new Error('Config payload fixture byte length 无效');
  }
  const payloadBytes = sourceBytes - 14;
  return encode(`{"payload":"${'x'.repeat(payloadBytes)}"}`);
}

function nodeJson(nodeCount) {
  if (!Number.isSafeInteger(nodeCount) || nodeCount < 2) {
    throw new Error('Config node fixture node count 无效');
  }
  const arrayItems = nodeCount - 2;
  return encode(`{"items":[${Array(arrayItems).fill('null').join(',')}]}`);
}

function depthJson(containerDepth) {
  if (!Number.isSafeInteger(containerDepth) || containerDepth < 1) {
    throw new Error('Config depth fixture container depth 无效');
  }
  let value = '0';
  for (let index = 0; index < containerDepth; index += 1) value = `{"x":${value}}`;
  return encode(value);
}

function encode(value) {
  return encoder.encode(value);
}
