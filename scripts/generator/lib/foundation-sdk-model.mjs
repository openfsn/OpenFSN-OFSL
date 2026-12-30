// Foundation 全局 descriptor 的 SDK 投影；参数方向、方法与结果字段只来自 IDL。
import { toPascalCase } from './emit-context-format.mjs';
import { loadSdkTargetsRegistry } from '../load-sdk-targets.mjs';

const carriers = {
  version: { ts: 'bigint', cpp: 'uint64_t', kind: 'uint64' },
  capability: { ts: 'number', cpp: 'uint32_t', kind: 'uint32', minimum: 0, maximum: 4294967295 },
  status: { ts: 'number', cpp: 'int32_t', kind: 'int32', minimum: -2147483648, maximum: 2147483647 },
  int32: { ts: 'number', cpp: 'int32_t', kind: 'int32', minimum: -2147483648, maximum: 2147483647 },
  uint32: { ts: 'number', cpp: 'uint32_t', kind: 'uint32', minimum: 0, maximum: 4294967295 },
  uint64: { ts: 'bigint', cpp: 'uint64_t', kind: 'uint64' },
};

export function buildFoundationSdkModels(symbols, failures, moduleName) {
  const registry = loadSdkTargetsRegistry();
  const templateGroups = registry.targets.map((target) => registry.templateGroups[target.foundationTemplateGroup] ?? []);
  for (const symbol of symbols.filter((entry) => entry.v2?.publicMethod)) {
    const owner = symbol.v2.publicOwner;
    const className = owner.split('.').at(-1);
    if (owner !== `${moduleName}.${className}` || templateGroups.some((paths) => !paths.some((path) => (
      path === `generator/templates/foundation/${className}.ts.ejs`
      || path === `generator/templates/foundation/${className}.hpp.ejs`
    )))) {
      failures.push(`${symbol.name}: Foundation SDK owner ${owner} 未登记同名 active 模板，禁止静默丢弃`);
    }
    const specializedRandom = className === 'SecureRandom' && symbol.v2.publicMethod === 'fill'
      && symbol.name === 'ofsn_random_bytes' && symbol.header === 'random' && symbol.result.type === 'status'
      && symbol.params.length === 2 && symbol.params[0].type === 'pointer'
      && symbol.params[0].pointee === 'uint8' && symbol.params[1].type === 'uint64';
    if (!specializedRandom && !symbol.params.every((param) => carriers[param.type])) {
      failures.push(`${symbol.name}: Foundation SDK 参数载体不受支持，禁止静默丢弃 owner ${owner}`);
    }
    if (symbol.params.some((param) => param.direction === 'out') && symbol.result.type !== 'status') {
      failures.push(`${symbol.name}: Foundation SDK scalar out 必须由 status 返回码控制`);
    }
  }
  const methods = symbols.filter((symbol) => symbol.v2?.publicMethod && symbol.params.every((param) => carriers[param.type]));
  const owners = new Map();
  for (const symbol of methods) {
    const owner = symbol.v2.publicOwner;
    const model = owners.get(owner) ?? { owner, className: owner.split('.').at(-1), functions: [] };
    const inputs = symbol.params.filter((param) => param.direction !== 'out').map(parameterModel);
    const outputs = symbol.params.filter((param) => param.direction === 'out').map(parameterModel);
    if (outputs.length === 0 && (symbol.result.type !== 'cstring' || symbol.result.ownership !== 'static')) {
      failures.push(`${symbol.name}: Foundation SDK 尚不支持此直接返回载体，禁止静默投影为字符串`);
    }
    const method = symbol.v2.publicMethod;
    const resultName = outputs.length > 0 ? `${toPascalCase(method)}Result` : null;
    model.functions.push({
      method, cName: symbol.v2.cSymbol, header: symbol.header, inputs, outputs, resultName, hasOutputs: outputs.length > 0,
      tsResultType: resultName ?? 'string', cppResultType: resultName ?? 'std::string',
      tsParameters: inputs.map((param) => `${param.name}: ${param.ts}`).join(', '),
      cppParameters: inputs.map((param) => `${param.cpp} ${param.name}`).join(', '),
      tsArguments: inputs.map((param) => param.name).join(', '),
      cppArguments: [...inputs.map((param) => param.name), ...outputs.map((param) => `&result.${param.name}`)].join(', '),
      outputsJson: JSON.stringify(outputs.map((param) => ({ name: param.name, kind: param.kind }))),
    });
    owners.set(owner, model);
  }
  return [...owners.values()];
}

function parameterModel(param) {
  return { ...param, ...carriers[param.type], needsRangeCheck: carriers[param.type].ts === 'number' };
}
