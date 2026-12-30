import {
  IssueReason,
  IssueSeverity,
  Capability,
  DeviceCategory,
  Runtime,
  Source,
  System,
  Visibility,
} from '@openfsn/ofsl-platform';
import {
  configureOfslRuntime,
  loadOfslWasm,
} from '@openfsn/ofsl-runtime';
import type { OfslContext } from '@openfsn/ofsl-runtime';

const CASE_ID = 'PLATFORM-P001-P002-P025-TS-WASM-001';
const UNIT = 'platform';
const PACKAGE = '@openfsn/ofsl-platform';

type PublicError = { code?: number | string; name?: string };

function publicError(error: unknown) {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null;
  const value = error as PublicError;
  if (typeof value.code !== 'number' && typeof value.code !== 'string') return null;
  return { code: value.code, name: value.name ?? 'OFSLError' };
}

function ensure(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function enumName(value: unknown, enumObject: typeof Source) {
  return typeof value === 'number' ? enumObject[value] : value;
}

function ensurePublicShape(result: Record<string, unknown>) {
  ensure(Object.keys(result).sort().join(',') === 'data,meta', 'Runtime.info 输出必须只包含 meta/data');
  const meta = result.meta as Record<string, unknown>;
  const data = result.data as Record<string, unknown>;
  ensure(Object.keys(meta).sort().join(',') === 'ageMs,coverage,issues,observedAtUtc,source,visibility', 'meta 含未声明字段');
  ensure(Object.keys(data).sort().join(',') === 'byteOrder,executionKind,pointerBits,processArchitecture,runtimeName,runtimeVersion', 'data 含未声明字段');
  const serialized = JSON.stringify(result);
  ensure(!/(?:password|passwd|token|secret|cwd|workingDirectory|processArgs|argv|homeDirectory|userName|deviceId|machineId|fingerprint)/iu.test(serialized), 'Runtime.info 输出包含敏感字段');
}

function ensureSystemInfoShape(result: Record<string, unknown>) {
  ensure(Object.keys(result).sort().join(',') === 'data,meta', 'System.info 输出必须只包含 meta/data');
  const meta = result.meta as Record<string, unknown>;
  const data = result.data as Record<string, unknown>;
  ensure(Object.keys(meta).sort().join(',') === 'ageMs,coverage,issues,observedAtUtc,source,visibility', 'System.info meta 含未声明字段');
  const fields = ['family', 'name', 'version', 'buildNumber', 'kernelName', 'kernelVersion'];
  ensure(Object.keys(data).sort().join(',') === [...fields].sort().join(','), 'System.info data 含未声明字段');
  const issues = meta.issues;
  ensure(Array.isArray(issues), 'System.info issues 必须为数组');
  const missing = fields.filter((field) => data[field] === null);
  for (const field of fields) {
    const value = data[field];
    ensure(value === null || typeof value === 'string', `System.info ${field} 必须为 string|null`);
  }
  ensure(issues.length === missing.length, 'System.info issue 数量必须与 null 字段数一致');
  for (const issue of issues as Array<Record<string, unknown>>) {
    ensure(typeof issue.field === 'string' && missing.includes(issue.field), 'System.info issue 必须对应 null 字段');
    ensure(issue.code === -5, 'System.info null 字段必须返回 -5');
    ensure(issue.reason === IssueReason.UNSUPPORTED, 'System.info null 字段 reason 必须为 UNSUPPORTED');
    ensure(issue.severity === IssueSeverity.WARNING, 'System.info null 字段 severity 必须为 WARNING');
    ensure(typeof issue.message === 'string' && issue.message.length > 0, 'System.info issue message 必须非空');
  }
  ensure(meta.coverage === (missing.length === 0 ? 1 : 2), 'System.info coverage 与字段可用性不一致');
  ensure(meta.visibility === (missing.length === fields.length ? Visibility.UNAVAILABLE : Visibility.PUBLIC), 'System.info visibility 与字段可用性不一致');
  const serialized = JSON.stringify(result);
  ensure(!/(?:password|passwd|token|secret|cwd|workingDirectory|processArgs|argv|homeDirectory|userName|deviceId|machineId|fingerprint)/iu.test(serialized), 'System.info 输出包含敏感字段');
}

function ensureCapabilityListShape(result: Record<string, unknown>) {
  ensure(Object.keys(result).sort().join(',') === 'items,meta,totalCount,truncated', 'Capability.list 输出必须只包含声明字段');
  const meta = result.meta as Record<string, unknown>;
  ensure(Object.keys(meta).sort().join(',') === 'ageMs,coverage,issues,observedAtUtc,source,visibility', 'Capability.list meta 含未声明字段');
  ensure(meta.source === Source.WEB, 'Capability.list source 必须为 WEB');
  ensure(meta.visibility === Visibility.PUBLIC, 'Capability.list visibility 必须为 PUBLIC');
  ensure(meta.coverage === 1, 'Capability.list 完整结果 coverage 必须为 COMPLETE');
  ensure(meta.ageMs === 0, 'Capability.list fresh 结果 ageMs 必须为 0');
  ensure(typeof meta.observedAtUtc === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(meta.observedAtUtc), 'Capability.list observedAtUtc 必须为毫秒 RFC3339 UTC');
  ensure(Array.isArray(meta.issues) && meta.issues.length === 0, 'Capability.list 完整结果 issues 必须为空');
  ensure(result.truncated === false, 'Capability.list 默认结果不得截断');
  ensure(result.totalCount === 25n, 'Capability.list totalCount 必须保持 bigint 25');
  const items = result.items as Array<Record<string, unknown>>;
  ensure(Array.isArray(items) && items.length === 25, 'Capability.list 必须按 P001-P025 返回 25 项');
  const expected = [
    ['platform.System.info', DeviceCategory.OTHER, true],
    ['platform.Runtime.info', DeviceCategory.OTHER, true],
    ['platform.Machine.info', DeviceCategory.OTHER, false],
    ['platform.Firmware.info', DeviceCategory.OTHER, false],
    ['platform.CPU.list', DeviceCategory.CPU, false],
    ['platform.RAM.info', DeviceCategory.RAM, true],
    ['platform.RAM.listModules', DeviceCategory.RAM, false],
    ['platform.GPU.list', DeviceCategory.GPU, false],
    ['platform.Display.list', DeviceCategory.DISPLAY, false],
    ['platform.Disk.list', DeviceCategory.DISK, false],
    ['platform.NetworkAdapter.list', DeviceCategory.NETWORK, false],
    ['platform.InputDevice.list', DeviceCategory.INPUT, false],
    ['platform.Peripheral.list', DeviceCategory.OTHER, false],
    ['platform.AudioDevice.list', DeviceCategory.AUDIO, false],
    ['platform.Camera.list', DeviceCategory.CAMERA, false],
    ['platform.Sensor.list', DeviceCategory.SENSOR, false],
    ['platform.Power.info', DeviceCategory.POWER, false],
    ['platform.Battery.list', DeviceCategory.BATTERY, false],
    ['platform.Environment.info', DeviceCategory.OTHER, false],
    ['platform.Environment.readVariable', DeviceCategory.OTHER, false],
    ['platform.Process.info', DeviceCategory.OTHER, false],
    ['platform.Process.readArguments', DeviceCategory.OTHER, false],
    ['platform.Process.readWorkingDirectory', DeviceCategory.OTHER, false],
    ['platform.Identifier.list', DeviceCategory.OTHER, false],
    ['platform.Capability.list', DeviceCategory.OTHER, true],
  ] as const;
  items.forEach((rawItem, index) => {
    const item = rawItem as Record<string, unknown>;
    const [name, category, available] = expected[index];
    ensure(item.name === name && item.category === category, `Capability.list 第 ${index + 1} 项顺序或 category 错误`);
    ensure(item.source === Source.WEB && item.available === available, `Capability.list 第 ${index + 1} 项 source/available 错误`);
    ensure(item.requiresPermission === (available ? false : null), `Capability.list 第 ${index + 1} 项 requiresPermission 错误`);
    ensure(typeof item.name === 'string', `Capability.list 第 ${index + 1} 项 name 必须为 string`);
  });
  const capabilityVariableText = [
    ...items.flatMap((item) => [item.reason, item.version, item.notes]),
    ...(meta.issues as Array<Record<string, unknown>>).map((issue) => issue.message),
  ];
  const serialized = JSON.stringify(capabilityVariableText, (_, value) => typeof value === 'bigint' ? value.toString() : value);
  ensure(!/(?:password|passwd|token|secret|cwd|workingDirectory|processArgs|argv|homeDirectory|userName|deviceId|machineId|fingerprint)/iu.test(serialized), 'Capability.list 可变文本包含敏感字段');
}

export async function runCase(wasmUrl: string | URL) {
  let allowed: OfslContext | null = null;
  let denied: OfslContext | null = null;
  try {
    configureOfslRuntime({ moduleUrls: { [UNIT]: wasmUrl } });
    const wasm = await loadOfslWasm(UNIT, { moduleUrl: wasmUrl });
    allowed = await wasm.createContext(['platform.runtime.read', 'platform.system.read', 'platform.capability.read']);
    const result = await Runtime.info(allowed, { maxAgeMs: 0 });
    const systemResult = await System.info(allowed, { maxAgeMs: 0 });
    const value = result as unknown as { meta: Record<string, unknown>; data: Record<string, unknown> };
    const systemValue = systemResult as unknown as { meta: Record<string, unknown>; data: Record<string, unknown> };
    ensurePublicShape(value as unknown as Record<string, unknown>);
    ensureSystemInfoShape(systemValue as unknown as Record<string, unknown>);
    const source = enumName(value.meta.source, Source);
    const systemSource = enumName(systemValue.meta.source, Source);
    ensure(source === 'WEB', `source 必须为 WEB，实际为 ${String(source)}`);
    ensure(systemSource === 'WEB', `System.info source 必须为 WEB，实际为 ${String(systemSource)}`);
    ensure(value.data.executionKind === 'WASM', 'executionKind 必须为 WASM');
    ensure(value.data.processArchitecture === 'WASM32', 'processArchitecture 必须为 WASM32');
    ensure(value.data.pointerBits === 32, 'pointerBits 必须为 32');
    ensure(value.data.byteOrder === 'LITTLE', 'byteOrder 必须为 LITTLE');
    ensure(value.meta.ageMs === 0, 'fresh Runtime.info 的 ageMs 必须为 0');
    ensure(typeof value.meta.observedAtUtc === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value.meta.observedAtUtc), 'observedAtUtc 必须为毫秒 RFC3339 UTC');
    ensure(systemValue.meta.ageMs === 0, 'fresh System.info 的 ageMs 必须为 0');
    ensure(typeof systemValue.meta.observedAtUtc === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(systemValue.meta.observedAtUtc), 'System.info observedAtUtc 必须为毫秒 RFC3339 UTC');
    const capabilityResult = await Capability.list(allowed, null, null);
    const capabilityValue = capabilityResult as unknown as Record<string, unknown>;
    ensureCapabilityListShape(capabilityValue);
    const ramCapabilities = await Capability.list(allowed, DeviceCategory.RAM, null);
    const ramCapabilityValue = ramCapabilities as unknown as Record<string, unknown>;
    const ramCapabilityItems = ramCapabilityValue.items as Array<Record<string, unknown>>;
    ensure(ramCapabilityItems.length === 2
      && ramCapabilityValue.totalCount === 2n
      && ramCapabilityValue.truncated === false
      && (ramCapabilityValue.meta as Record<string, unknown>).ageMs === 0
      && ramCapabilityItems[0]?.name === 'platform.RAM.info'
      && ramCapabilityItems[1]?.name === 'platform.RAM.listModules', 'Capability.list RAM 分类筛选错误');
    const limitedCapabilities = await Capability.list(allowed, null, { query: null, maxItems: 1 });
    const limitedValue = limitedCapabilities as unknown as Record<string, unknown>;
    const limitedMeta = limitedValue.meta as Record<string, unknown>;
    ensure((limitedValue.items as unknown[]).length === 1
      && limitedValue.truncated === true
      && limitedValue.totalCount === 25n
      && limitedMeta.coverage === 2
      && limitedMeta.ageMs === 0
      && Array.isArray(limitedMeta.issues)
      && limitedMeta.issues.length > 0, 'Capability.list 截断元数据错误');

    denied = await wasm.createContext([]);
    let deniedError: ReturnType<typeof publicError> = null;
    try {
      await Runtime.info(denied, { maxAgeMs: 0 });
    } catch (error) {
      deniedError = publicError(error);
    }
    ensure(deniedError?.code === -9, `缺少 platform.runtime.read 必须返回 -9，实际为 ${String(deniedError?.code)}`);
    let deniedSystemError: ReturnType<typeof publicError> = null;
    try {
      await System.info(denied, { maxAgeMs: 0 });
    } catch (error) {
      deniedSystemError = publicError(error);
    }
    ensure(deniedSystemError?.code === -9, `缺少 platform.system.read 必须返回 -9，实际为 ${String(deniedSystemError?.code)}`);
    let deniedCapabilityError: ReturnType<typeof publicError> = null;
    try {
      await Capability.list(denied, null, null);
    } catch (error) {
      deniedCapabilityError = publicError(error);
    }
    ensure(deniedCapabilityError?.code === -9, `缺少 platform.capability.read 必须返回 -9，实际为 ${String(deniedCapabilityError?.code)}`);

    return {
      schemaVersion: 'ofsl-platform-example@2',
      package: PACKAGE,
      unit: UNIT,
      runtime: 'ts-wasm',
      caseId: CASE_ID,
      status: 'PASS' as const,
      authorized: {
        source,
        systemSource,
        capability: {
          source: (capabilityValue.meta as Record<string, unknown>).source,
          itemCount: (capabilityValue.items as unknown[]).length,
          totalCount: capabilityValue.totalCount,
          truncated: capabilityValue.truncated,
          ageMs: (capabilityValue.meta as Record<string, unknown>).ageMs,
        },
        executionKind: value.data.executionKind,
        processArchitecture: value.data.processArchitecture,
        pointerBits: value.data.pointerBits,
        byteOrder: value.data.byteOrder,
        ageMs: value.meta.ageMs,
        observedAtUtc: value.meta.observedAtUtc,
        system: systemValue.data,
      },
      unauthorizedStatus: deniedError?.code ?? null,
      unauthorizedSystemStatus: deniedSystemError?.code ?? null,
      unauthorizedCapabilityStatus: deniedCapabilityError?.code ?? null,
      errorCode: null,
    };
  } catch (error) {
    return {
      schemaVersion: 'ofsl-platform-example@2',
      package: PACKAGE,
      unit: UNIT,
      runtime: 'ts-wasm',
      caseId: CASE_ID,
      status: 'FAIL' as const,
      authorized: null,
      unauthorizedStatus: null,
      unauthorizedSystemStatus: null,
      unauthorizedCapabilityStatus: null,
      errorCode: publicError(error),
    };
  } finally {
    if (denied) await denied.destroy().catch(() => undefined);
    if (allowed) await allowed.destroy().catch(() => undefined);
  }
}
