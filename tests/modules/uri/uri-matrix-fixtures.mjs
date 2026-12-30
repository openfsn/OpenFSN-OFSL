// @aiep ofsl-uri-url-module-development-plan#feature/uri-core
import {
  materializeUriTestData,
} from '../../uri/browser/uriTestData.mjs';

export function materializeInput({ moduleName, rawInput }) {
  if (moduleName !== 'uri') throw new Error('URI matrix 输入物化模块名无效');
  return materializeValue(rawInput);
}

function materializeValue(value) {
  if (Array.isArray(value)) return value.map((item) => materializeValue(item));
  if (value === null || typeof value !== 'object') return value;

  if (Object.hasOwn(value, '$uriTestData')) {
    if (Object.keys(value).length !== 1) throw new Error('URI matrix 输入数据标记形状无效');
    return materializeUriTestData(value.$uriTestData);
  }

  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, materializeValue(item)]));
}
