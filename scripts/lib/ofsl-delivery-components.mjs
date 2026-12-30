import { readFileSync } from 'node:fs';

import { validateJsonAgainstSchema } from './ofsl-contract-utils.mjs';

const schema = JSON.parse(readFileSync(new URL('../../ofsl/schema/modules.v1.schema.json', import.meta.url), 'utf8'));
const declarationSchema = { $ref: '#/$defs/delivery', $defs: schema.$defs };
const componentReference = /^(?:unit|composition):[a-z][a-z0-9_]*\/[a-z][a-z0-9_-]*$/u;
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function validateOfslDeliveryOptions(delivery) {
  if (delivery === undefined) return [];
  const diagnostics = [];
  const error = (path, message, code = 'OFSL_DELIVERY_SELECTION_INVALID') => diagnostics.push({ code, path, message });
  if (!isRecord(delivery)) {
    error('options.delivery', 'delivery 必须是对象');
    return diagnostics;
  }
  for (const key of Object.keys(delivery)) {
    if (!['components', 'installer'].includes(key)) error(`options.delivery.${key}`, '包含不支持的配置项');
  }
  if (delivery.components !== undefined) {
    if (!Array.isArray(delivery.components) || delivery.components.some((item) => typeof item !== 'string' || !componentReference.test(item))) {
      error('options.delivery.components', '组件必须使用限定的 unit 或 composition 标识与组件 id');
    } else if (new Set(delivery.components).size !== delivery.components.length) {
      error('options.delivery.components', '组件选择不得重复', 'OFSL_DELIVERY_COMPONENT_DUPLICATE');
    }
  }
  if (delivery.installer !== undefined && delivery.installer !== 'none') {
    error('options.delivery.installer', '当前没有已准入安装器，installer 必须为 none', 'OFSL_DELIVERY_INSTALLER_INVALID');
  }
  return diagnostics;
}

export function resolveOfslDeliveryComponents({ options, modulesRegistry, packages, error }) {
  const selection = isRecord(options.delivery) ? options.delivery : {};
  const selected = Array.isArray(selection.components) ? selection.components.filter((item) => typeof item === 'string') : [];
  const declarations = new Map();
  const owners = [
    ...Object.entries(modulesRegistry.modules).map(([name, entry]) => [`unit:${name}`, entry]),
    ...Object.entries(modulesRegistry.sdkCompositions).map(([name, entry]) => [`composition:${name}`, entry]),
  ];
  for (const [owner, entry] of owners) {
    if (entry.delivery === undefined) continue;
    const failures = validateJsonAgainstSchema(entry.delivery, declarationSchema);
    if (failures.length > 0) {
      error('OFSL_DELIVERY_DECLARATION_INVALID', `${owner}.delivery`, failures.join('；'));
      continue;
    }
    for (const component of entry.delivery.optionalComponents) {
      const reference = `${owner}/${component.id}`;
      if (declarations.has(reference)) error('OFSL_DELIVERY_DECLARATION_INVALID', reference, '同一 owner 不得重复声明组件 id');
      else declarations.set(reference, { owner, ...component });
    }
  }
  for (const [reference, component] of declarations) {
    for (const dependency of component.requires) {
      if (!declarations.has(dependency) || dependency === reference) {
        error('OFSL_DELIVERY_DECLARATION_INVALID', reference, '组件依赖必须引用其他真实声明，不能引用自身');
      }
    }
  }
  const visiting = new Set();
  const visited = new Set();
  const visit = (reference) => {
    if (visiting.has(reference)) {
      error('OFSL_DELIVERY_DECLARATION_INVALID', reference, '组件依赖不得成环');
      return;
    }
    if (visited.has(reference) || !declarations.has(reference)) return;
    visiting.add(reference);
    for (const dependency of declarations.get(reference).requires) visit(dependency);
    visiting.delete(reference);
    visited.add(reference);
  };
  for (const reference of declarations.keys()) visit(reference);

  const selectedOwners = new Set();
  for (const profile of Array.isArray(options.profiles) ? options.profiles : []) {
    if (modulesRegistry.modules[profile]) selectedOwners.add(`unit:${profile}`);
    const composition = modulesRegistry.sdkCompositions[profile];
    if (composition) {
      selectedOwners.add(`composition:${profile}`);
      for (const unit of Array.isArray(composition.contractUnits) ? composition.contractUnits : []) selectedOwners.add(`unit:${unit}`);
    }
  }
  for (const reference of selected) {
    const component = declarations.get(reference);
    if (!component) {
      error('OFSL_DELIVERY_COMPONENT_UNKNOWN', reference, '组件没有对应 module 或 composition 的唯一声明');
      continue;
    }
    if (!selectedOwners.has(component.owner)) error('OFSL_DELIVERY_PROFILE_MISMATCH', reference, '组件所属 profile 未被显式选择');
    for (const dependency of component.requires) {
      if (!selected.includes(dependency)) error('OFSL_DELIVERY_DEPENDENCY_MISSING', reference, `必须显式选择依赖组件：${dependency}`);
    }
    if (component.status === 'staged' || packages[component.owner]?.stage === 'staged') {
      error('OFSL_DELIVERY_COMPONENT_STAGED', reference, 'staged 组件或 owner 尚无交付资格');
    } else {
      // 只有 G5 原 owner 的真实包闭包与兼容准入才能开放组件交付。
      error('OFSL_DELIVERY_ACTIVE_NOT_ADMITTED', reference, '当前没有已准入的可选组件包事实，禁止投影或安装');
    }
  }
  return { components: [], installer: 'none' };
}
