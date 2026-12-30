export function buildCNativeSmokeSource(unit, idl) {
  if (!idl || idl.module !== unit) throw new Error(`C 消费者 smoke 缺少匹配的 ${unit} IDL`);
  const functionSymbol = (owner, method) => {
    const candidate = listFunctions(idl).find(({ fn }) => fn.publicOwner === owner && fn.publicMethod === method)?.fn;
    if (!candidate?.cSymbol) throw new Error(`C 消费者 smoke 缺少 IDL canonical API：${unit}/${owner}.${method}`);
    return candidate.cSymbol;
  };
  const enumValue = (name, valueName) => {
    const definition = idl.types?.[name];
    const value = definition?.kind === 'enum' ? definition.values?.find((item) => item.name === valueName) : null;
    if (!Number.isInteger(value?.value)) throw new Error(`C 消费者 smoke 缺少 IDL 枚举值：${unit}/${name}.${valueName}`);
    return `(ofsn_${unit}_${snakeCase(name)}_t)${value.value}`;
  };
  if (unit === 'foundation') {
    const versionSymbol = idl.contract?.globalSymbols?.find((symbol) => symbol.v2?.publicSubject === 'version')?.v2?.cSymbol;
    if (!versionSymbol) throw new Error('foundation C 消费者 smoke 缺少 IDL version globalSymbol');
    return `#include "ofsn_abi.h"\nint main(void) { ofsn_version_t version = 0; return ${versionSymbol}(&version) == OFSN_OK && version == OFSN_ABI_VERSION ? 0 : 1; }\n`;
  }

  const header = `ofsn_${unit}.h`;
  let body;
  if (unit === 'numeric') {
    const compare = functionSymbol('numeric.NumericComparison', 'compare');
    const int32 = enumValue('Type', 'INT32');
    body = `int32_t order = 0; if (${compare}(${int32}, 1, ${int32}, 2, &order) != OFSN_OK) return 1; return order == -1 ? 0 : 1;`;
  } else if (unit === 'math') {
    const unary = functionSymbol('math.Math', 'unary');
    const floor = enumValue('Operation', 'FLOOR');
    const float32 = enumValue('Type', 'FLOAT32');
    body = `uint64_t output = 0; if (${unary}(${floor}, ${float32}, UINT64_C(0x3fc00000), &output) != OFSN_OK) return 1; return output == UINT64_C(0x3f800000) ? 0 : 1;`;
  } else if (unit === 'binary') {
    const write = functionSymbol('binary.BinaryWriter', 'writeNumeric');
    const bigEndian = enumValue('ByteOrder', 'BIG_ENDIAN');
    const uint16 = enumValue('Type', 'UINT16');
    body = `uint8_t* output = (uint8_t*)ofsn_alloc(2); if (output == 0) return 1; uint64_t output_length = 0; const ofsn_status_t status = ${write}(${uint16}, UINT64_C(4660), ${bigEndian}, output, 2, &output_length); const int matches = status == OFSN_OK && output_length == 2 && output[0] == 0x12 && output[1] == 0x34; ofsn_free(output); return matches ? 0 : 1;`;
  } else if (unit === 'memory_buffer') {
    const equals = functionSymbol('memory_buffer.Bytes', 'equals');
    body = `const uint8_t expected[2] = {1, 2}; uint8_t* left = (uint8_t*)ofsn_alloc(2); uint8_t* right = (uint8_t*)ofsn_alloc(2); if (left == 0 || right == 0) { ofsn_free(left); ofsn_free(right); return 1; } for (uint64_t index = 0; index < 2; index += 1) { left[index] = expected[index]; right[index] = expected[index]; } int32_t equal = 0; const ofsn_status_t status = ${equals}(left, 2, right, 2, &equal); ofsn_free(left); ofsn_free(right); return status == OFSN_OK && equal == 1 ? 0 : 1;`;
  } else if (unit === 'text_codec') {
    const isAscii = functionSymbol('text_codec.UTF8', 'isAscii');
    body = `const uint8_t expected[2] = {0x4f, 0x46}; uint8_t* input = (uint8_t*)ofsn_alloc(2); if (input == 0) return 1; for (uint64_t index = 0; index < 2; index += 1) input[index] = expected[index]; int32_t ascii = 0; const ofsn_status_t status = ${isAscii}(input, 2, &ascii); ofsn_free(input); return status == OFSN_OK && ascii == 1 ? 0 : 1;`;
  } else if (unit === 'collections') {
    const create = functionSymbol('collections.Deque', 'create');
    const size = functionSymbol('collections.Deque', 'size');
    const dispose = functionSymbol('collections.Deque', 'dispose');
    const int32 = enumValue('ValueKind', 'INT32');
    body = `ofsn_collections_deque_t* deque = 0; if (${create}(${int32}, 4, 64, &deque) != OFSN_OK) return 1; uint64_t size = UINT64_MAX; const ofsn_status_t size_status = ${size}(deque, &size); const ofsn_status_t dispose_status = ${dispose}(deque); return size_status == OFSN_OK && size == 0 && dispose_status == OFSN_OK ? 0 : 1;`;
  } else if (unit === 'time') {
    const compare = functionSymbol('time.Duration', 'compare');
    body = `const uint8_t left_json[] = "{\\\"nanoseconds\\\":0,\\\"seconds\\\":\\\"1\\\"}"; const uint8_t right_json[] = "{\\\"nanoseconds\\\":0,\\\"seconds\\\":\\\"2\\\"}"; const uint64_t left_length = sizeof(left_json) - 1; const uint64_t right_length = sizeof(right_json) - 1; uint8_t* left = (uint8_t*)ofsn_alloc(left_length); uint8_t* right = (uint8_t*)ofsn_alloc(right_length); if (left == 0 || right == 0) { ofsn_free(left); ofsn_free(right); return 1; } for (uint64_t index = 0; index < left_length; index += 1) left[index] = left_json[index]; for (uint64_t index = 0; index < right_length; index += 1) right[index] = right_json[index]; int32_t order = 2; const ofsn_status_t status = ${compare}(left, left_length, right, right_length, &order); ofsn_free(left); ofsn_free(right); return status == OFSN_OK && order == -1 ? 0 : 1;`;
  } else if (unit === 'deterministic_random') {
    const derive = functionSymbol('deterministic_random.Random', 'derive');
    body = `uint64_t first = 0; uint64_t second = 0; if (${derive}(7, &first) != OFSN_OK || ${derive}(7, &second) != OFSN_OK) return 1; return first == second ? 0 : 1;`;
  } else if (unit === 'atomic') {
    const create = functionSymbol('atomic.AtomicValue', 'create');
    const load = functionSymbol('atomic.AtomicValue', 'load');
    const dispose = functionSymbol('atomic.AtomicValue', 'dispose');
    const uint64 = enumValue('Type', 'UINT64');
    const relaxed = enumValue('MemoryOrder', 'RELAXED');
    body = `ofsn_atomic_value_t* value = 0; if (${create}(${uint64}, 7, &value) != OFSN_OK) return 1; uint64_t loaded = 0; const ofsn_status_t load_status = ${load}(value, ${relaxed}, &loaded); const ofsn_status_t dispose_status = ${dispose}(value); return load_status == OFSN_OK && loaded == 7 && dispose_status == OFSN_OK ? 0 : 1;`;
  } else if (unit === 'synchronization') {
    const create = functionSymbol('synchronization.Mutex', 'create');
    const lock = functionSymbol('synchronization.Mutex', 'lock');
    const unlock = functionSymbol('synchronization.Mutex', 'unlock');
    const dispose = functionSymbol('synchronization.Mutex', 'dispose');
    body = `ofsn_mutex_t* mutex = 0; if (${create}(&mutex) != OFSN_OK) return 1; const ofsn_status_t lock_status = ${lock}(mutex); const ofsn_status_t unlock_status = lock_status == OFSN_OK ? ${unlock}(mutex) : lock_status; const ofsn_status_t dispose_status = ${dispose}(mutex); return lock_status == OFSN_OK && unlock_status == OFSN_OK && dispose_status == OFSN_OK ? 0 : 1;`;
  } else if (unit === 'execution') {
    const currentIdentifier = functionSymbol('execution.Thread', 'currentIdentifier');
    body = `uint64_t first = 0; uint64_t second = 0; if (${currentIdentifier}(&first) != OFSN_OK || ${currentIdentifier}(&second) != OFSN_OK) return 1; return first == second ? 0 : 1;`;
  } else {
    throw new Error(`C 消费者 smoke 尚未为 ${unit} 定义 IDL canonical 调用`);
  }
  return `#include "${header}"\n#include <stdint.h>\nint main(void) { ${body} }\n`;
}

function snakeCase(value) {
  return value.replace(/[A-Z]/gu, (character, index) => `${index === 0 ? '' : '_'}${character.toLowerCase()}`);
}

function listFunctions(idl) {
  return Object.values(idl.services ?? {}).flatMap((service) => Object.entries(service.functions ?? {})
    .map(([name, fn]) => ({ name, fn })));
}
