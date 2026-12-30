// 私有结果描述符辅助：归一化调用描述、分类结果类型并确定标量槽尺寸。

export interface ResultSpecLike {
  name?: string;
  kind?: string;
  resultKind?: string;
  type?: string;
  item?: string;
  value?: string;
  optional?: boolean;
  width?: number;
  scalarWidth?: number;
  signed?: boolean;
  copyBackInputs?: number | readonly number[];
  outputs?: ReadonlyArray<object>;
  explicitOutParams?: ReadonlyArray<object>;
  companion?: { name: string; byteLength: number };
}

export function normalizeResultSpec(
  resultKind: string | ResultSpecLike | undefined,
  options?: ResultSpecLike,
): ResultSpecLike {
  const suppliedOptions = options && typeof options === 'object' ? options : {};
  if (resultKind && typeof resultKind === 'object') {
    return { ...resultKind, ...suppliedOptions };
  }
  return { ...suppliedOptions, kind: resultKind ?? suppliedOptions.resultKind ?? suppliedOptions.kind ?? 'void' };
}

export function normalizeResultKind(kind: string | undefined, result: ResultSpecLike): string | undefined {
  if (typeof kind !== 'string') return kind;
  if (kind === 'optional') {
    result.optional = true;
    return normalizeResultKind(result.item ?? result.value ?? 'bytes', result);
  }
  if (kind === 'scalar' && typeof result.type === 'string') {
    return normalizeResultKind(result.type, result);
  }
  if (kind === 'buffer') return 'bytes';
  if (kind.startsWith('optional_')) {
    result.optional = true;
    return kind.slice('optional_'.length);
  }
  return kind;
}

export function isScalarResultKind(kind: string | undefined): boolean {
  return typeof kind === 'string' && /^(?:bool|scalar|u?int(?:8|16|32|64)|float(?:32|64))$/.test(kind);
}

export function isBufferResultKind(kind: string | undefined): boolean {
  return kind === 'bytes' || kind === 'string' || kind === 'utf8_json';
}

export function scalarSlotSize(_kind: string | undefined, result: ResultSpecLike): 1 | 2 | 4 | 8 {
  if (result.scalarWidth === 1 || result.width === 8) return 1;
  if (result.scalarWidth === 2 || result.width === 16) return 2;
  if (_kind !== undefined && ['int64', 'uint64', 'float64'].includes(_kind)) return 8;
  return 4;
}
