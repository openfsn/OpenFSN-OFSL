// @aiep ofsl-uri-url-module-development-plan#feature/uri-core

export const FORM_QUERY_CONTROLS_TEST_DATA = 'form-query-controls-44000';
export const FORM_QUERY_CONTROL_COUNT = 44000;

const FORM_QUERY_ITEM_LIMIT = 4096;
const URI_STRING_BYTE_LIMIT = 65536;

export function materializeUriTestData(testData) {
  switch (testData) {
    case FORM_QUERY_CONTROLS_TEST_DATA:
      return makeFormQueryControlsInput(testData);
    case 'uri-string-at-limit':
      return 'a'.repeat(URI_STRING_BYTE_LIMIT);
    case 'uri-string-over-limit':
      return 'a'.repeat(URI_STRING_BYTE_LIMIT + 1);
    case 'form-query-string-at-limit':
      return `q=${'中'.repeat(21844)}aa`;
    case 'form-query-string-over-limit':
      return `q=${'中'.repeat(21844)}aaa`;
    case 'form-query-format-value-at-limit':
      return 'a'.repeat(URI_STRING_BYTE_LIMIT - 2);
    case 'form-query-format-value-over-limit':
      return 'a'.repeat(URI_STRING_BYTE_LIMIT - 1);
    case 'form-query-items-at-limit':
      return `${'q=&'.repeat(FORM_QUERY_ITEM_LIMIT - 1)}q=`;
    case 'form-query-items-over-limit':
      return `${'q=&'.repeat(FORM_QUERY_ITEM_LIMIT)}q=`;
    case 'form-query-entries-over-limit':
      return Array.from({ length: FORM_QUERY_ITEM_LIMIT + 1 }, () => ({ key: 'q', value: '' }));
    default:
      throw new Error(`URI 测试输入数据标记无效: ${String(testData)}`);
  }
}

export function makeFormQueryControlsInput(testData) {
  if (testData !== FORM_QUERY_CONTROLS_TEST_DATA) {
    throw new Error('URI 测试输入数据标记无效');
  }
  return `q=${String.fromCharCode(1).repeat(FORM_QUERY_CONTROL_COUNT)}`;
}
