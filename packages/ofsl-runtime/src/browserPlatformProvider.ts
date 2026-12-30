// @aiep ofsl-platform-plan-0004-v2-15-app-capabilities#feature/plan0004-pal-security-impl
// @openfsn/ofsl-runtime 浏览器 Platform deferred 桥接（Clipboard / Notification）。
// 仅依赖 Web/ECMAScript 标准全局对象，禁止引入任何 Node 专用 API，兼容纯浏览器与无 DOM 测试环境。

import type { OfslDeferredDispatcher } from './runtimeTypes.js';
import { OFSL_SECURITY_LIMITS } from './securityLimits.js';
import { parseStrictJson } from './strictJson.js';

const OFSN_OK = 0;
const OFSN_ERR_INVALID_ARG = -2;
const OFSN_PLATFORM_ERR_PAYLOAD_TOO_LARGE = -45001;
const OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE = -45002;
const OFSN_PLATFORM_ERR_NOTIFICATION_UNAVAILABLE = -45003;
const OFSN_PLATFORM_SOURCE_WEB = 6;

const MAX_CLIPBOARD_BYTES = 4 * 1024 * 1024;
const MAX_NOTIFICATION_TITLE_BYTES = 256;
const MAX_NOTIFICATION_BODY_BYTES = 4096;
const MAX_NOTIFICATION_SUBTITLE_BYTES = 256;
const MAX_NOTIFICATION_TAG_BYTES = 128;
const BINARY_MIME_TYPE = 'application/octet-stream';

// 魔数前缀：ASCII "OFCB"（0x4f, 0x46, 0x43, 0x42），标识 clipboard.writeBytes 原始二进制载荷。
const CLIPBOARD_BYTES_MAGIC_0 = 0x4f;
const CLIPBOARD_BYTES_MAGIC_1 = 0x46;
const CLIPBOARD_BYTES_MAGIC_2 = 0x43;
const CLIPBOARD_BYTES_MAGIC_3 = 0x42;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

interface BrowserBlobLike {
  arrayBuffer(): Promise<ArrayBuffer>;
}

interface BrowserClipboardItemLike {
  readonly types?: readonly string[];
  getType?(type: string): Promise<BrowserBlobLike>;
}

interface BrowserClipboardGlobalLike {
  readText?(): Promise<string>;
  writeText?(text: string): Promise<void>;
  read?(): Promise<readonly BrowserClipboardItemLike[]>;
  write?(data: readonly unknown[]): Promise<void>;
}

interface BrowserNotificationCtorLike {
  readonly permission?: string;
  new (title: string, options?: Record<string, unknown>): unknown;
}

interface BrowserGlobalPlatformLike {
  navigator?: {
    clipboard?: BrowserClipboardGlobalLike;
  };
  Notification?: BrowserNotificationCtorLike;
  ClipboardItem?: new (items: Record<string, unknown>) => unknown;
  Blob?: new (parts: unknown[], options?: { type?: string }) => unknown;
}

/** 浏览器剪贴板适配器接口，支持原生 Clipboard API 与无 DOM 单元测试注入。 */
export interface BrowserPlatformClipboardAdapter {
  readText?(): string | Promise<string>;
  writeText?(text: string): void | Promise<void>;
  readBytes?(): Uint8Array | null | Promise<Uint8Array | null>;
  writeBytes?(data: Uint8Array): void | Promise<void>;
  read?(): readonly BrowserClipboardItemLike[] | Promise<readonly BrowserClipboardItemLike[]>;
  write?(data: readonly unknown[]): void | Promise<void>;
}

/** 浏览器系统通知适配器接口，支持原生 Notification 权限探测与无 DOM 单元测试注入。 */
export interface BrowserPlatformNotificationAdapter {
  permission?: 'default' | 'denied' | 'granted' | string;
  send(input: {
    title: string;
    body: string;
    subtitle: string | null;
    tag: string | null;
    silent: boolean | null;
  }):
    | { delivered?: boolean; notificationId?: string | null }
    | string
    | void
    | Promise<{ delivered?: boolean; notificationId?: string | null } | string | void>;
}

/** createBrowserPlatformDeferredDispatcher 配置项。 */
export interface BrowserPlatformProviderOptions {
  clipboard?: BrowserPlatformClipboardAdapter;
  notification?: BrowserPlatformNotificationAdapter;
  browserHost?: {
    clipboard?: BrowserPlatformClipboardAdapter;
    notification?: BrowserPlatformNotificationAdapter;
  };
}

function emptyResult(status: number): { output: Uint8Array; status: number } {
  return { output: new Uint8Array(0), status };
}

function isClipboardWriteBytesMagic(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4
    && bytes[0] === CLIPBOARD_BYTES_MAGIC_0
    && bytes[1] === CLIPBOARD_BYTES_MAGIC_1
    && bytes[2] === CLIPBOARD_BYTES_MAGIC_2
    && bytes[3] === CLIPBOARD_BYTES_MAGIC_3;
}

function getGlobalPlatform(): BrowserGlobalPlatformLike {
  return globalThis as unknown as BrowserGlobalPlatformLike;
}

async function handleClipboardWriteBytes(
  payload: Uint8Array,
  clipboardAdapter: BrowserPlatformClipboardAdapter | undefined,
): Promise<{ output: Uint8Array; status: number }> {
  if (payload.byteLength > MAX_CLIPBOARD_BYTES) {
    return emptyResult(OFSN_PLATFORM_ERR_PAYLOAD_TOO_LARGE);
  }
  const copied = new Uint8Array(payload);

  if (clipboardAdapter !== undefined) {
    if (typeof clipboardAdapter.writeBytes === 'function') {
      try {
        await clipboardAdapter.writeBytes(copied);
        return emptyResult(OFSN_OK);
      } catch {
        return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
      }
    }
    if (typeof clipboardAdapter.write === 'function') {
      const globals = getGlobalPlatform();
      if (typeof globals.ClipboardItem !== 'function' || typeof globals.Blob !== 'function') {
        return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
      }
      try {
        const blob = new globals.Blob([copied.buffer], { type: BINARY_MIME_TYPE });
        const item = new globals.ClipboardItem({ [BINARY_MIME_TYPE]: blob });
        await clipboardAdapter.write([item]);
        return emptyResult(OFSN_OK);
      } catch {
        return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
      }
    }
    return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
  }

  const globals = getGlobalPlatform();
  const navClipboard = globals.navigator?.clipboard;
  if (
    !navClipboard
    || typeof navClipboard.write !== 'function'
    || typeof globals.ClipboardItem !== 'function'
    || typeof globals.Blob !== 'function'
  ) {
    return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
  }
  try {
    const blob = new globals.Blob([copied.buffer], { type: BINARY_MIME_TYPE });
    const item = new globals.ClipboardItem({ [BINARY_MIME_TYPE]: blob });
    await navClipboard.write([item]);
    return emptyResult(OFSN_OK);
  } catch {
    return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
  }
}

async function handleClipboardReadText(
  clipboardAdapter: BrowserPlatformClipboardAdapter | undefined,
): Promise<{ output: Uint8Array; status: number }> {
  let text: unknown;
  if (clipboardAdapter !== undefined) {
    if (typeof clipboardAdapter.readText !== 'function') {
      return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
    }
    try {
      text = await clipboardAdapter.readText();
    } catch {
      return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
    }
  } else {
    const navClipboard = getGlobalPlatform().navigator?.clipboard;
    if (!navClipboard || typeof navClipboard.readText !== 'function') {
      return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
    }
    try {
      text = await navClipboard.readText();
    } catch {
      return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
    }
  }

  if (typeof text !== 'string') {
    return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
  }
  const output = utf8Encoder.encode(text);
  if (output.byteLength > MAX_CLIPBOARD_BYTES) {
    return emptyResult(OFSN_PLATFORM_ERR_PAYLOAD_TOO_LARGE);
  }
  return { output, status: OFSN_OK };
}

async function handleClipboardWriteText(
  req: Record<string, unknown>,
  clipboardAdapter: BrowserPlatformClipboardAdapter | undefined,
): Promise<{ output: Uint8Array; status: number }> {
  if (typeof req.text !== 'string') {
    return emptyResult(OFSN_ERR_INVALID_ARG);
  }
  const encoded = utf8Encoder.encode(req.text);
  if (encoded.byteLength > MAX_CLIPBOARD_BYTES) {
    return emptyResult(OFSN_PLATFORM_ERR_PAYLOAD_TOO_LARGE);
  }

  if (clipboardAdapter !== undefined) {
    if (typeof clipboardAdapter.writeText !== 'function') {
      return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
    }
    try {
      await clipboardAdapter.writeText(req.text);
      return emptyResult(OFSN_OK);
    } catch {
      return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
    }
  }

  const navClipboard = getGlobalPlatform().navigator?.clipboard;
  if (!navClipboard || typeof navClipboard.writeText !== 'function') {
    return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
  }
  try {
    await navClipboard.writeText(req.text);
    return emptyResult(OFSN_OK);
  } catch {
    return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
  }
}

async function readClipboardItemsToResult(
  readFn: () => readonly BrowserClipboardItemLike[] | Promise<readonly BrowserClipboardItemLike[]>,
): Promise<{ output: Uint8Array; status: number }> {
  let items: readonly BrowserClipboardItemLike[];
  try {
    items = await readFn();
  } catch {
    return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
  }
  if (!Array.isArray(items) || items.length === 0) {
    return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
  }

  let selectedItem: BrowserClipboardItemLike | undefined;
  let selectedType: string | undefined;
  for (const item of items) {
    if (
      item
      && Array.isArray(item.types)
      && item.types.includes(BINARY_MIME_TYPE)
      && typeof item.getType === 'function'
    ) {
      selectedItem = item;
      selectedType = BINARY_MIME_TYPE;
      break;
    }
  }
  if (!selectedItem) {
    const first = items[0];
    if (
      first
      && Array.isArray(first.types)
      && first.types.length > 0
      && typeof first.types[0] === 'string'
      && typeof first.getType === 'function'
    ) {
      selectedItem = first;
      selectedType = first.types[0];
    }
  }

  if (!selectedItem || !selectedType || typeof selectedItem.getType !== 'function') {
    return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
  }

  try {
    const blob = await selectedItem.getType(selectedType);
    if (!blob || typeof blob.arrayBuffer !== 'function') {
      return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (bytes.byteLength === 0) {
      return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
    }
    if (bytes.byteLength > MAX_CLIPBOARD_BYTES) {
      return emptyResult(OFSN_PLATFORM_ERR_PAYLOAD_TOO_LARGE);
    }
    return { output: bytes, status: OFSN_OK };
  } catch {
    return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
  }
}

async function handleClipboardReadBytes(
  clipboardAdapter: BrowserPlatformClipboardAdapter | undefined,
): Promise<{ output: Uint8Array; status: number }> {
  if (clipboardAdapter !== undefined) {
    if (typeof clipboardAdapter.readBytes === 'function') {
      let raw: unknown;
      try {
        raw = await clipboardAdapter.readBytes();
      } catch {
        return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
      }
      if (!(raw instanceof Uint8Array) || raw.byteLength === 0) {
        return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
      }
      if (raw.byteLength > MAX_CLIPBOARD_BYTES) {
        return emptyResult(OFSN_PLATFORM_ERR_PAYLOAD_TOO_LARGE);
      }
      return { output: new Uint8Array(raw), status: OFSN_OK };
    }
    if (typeof clipboardAdapter.read === 'function') {
      return readClipboardItemsToResult(() => clipboardAdapter.read!());
    }
    return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
  }

  const navClipboard = getGlobalPlatform().navigator?.clipboard;
  if (!navClipboard || typeof navClipboard.read !== 'function') {
    return emptyResult(OFSN_PLATFORM_ERR_CLIPBOARD_UNAVAILABLE);
  }
  return readClipboardItemsToResult(() => navClipboard.read!());
}

function hasControlByte(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.byteLength; i += 1) {
    const b = bytes[i];
    if (b < 0x20 || b === 0x7f) return true;
  }
  return false;
}

async function handleNotificationSend(
  req: Record<string, unknown>,
  notificationAdapter: BrowserPlatformNotificationAdapter | undefined,
): Promise<{ output: Uint8Array; status: number }> {
  if (typeof req.title !== 'string' || typeof req.body !== 'string') {
    return emptyResult(OFSN_ERR_INVALID_ARG);
  }
  if (req.options !== undefined && req.options !== null && (typeof req.options !== 'object' || Array.isArray(req.options))) {
    return emptyResult(OFSN_ERR_INVALID_ARG);
  }
  const reqOptions = req.options as Record<string, unknown> | null | undefined;
  const rawSubtitle = req.subtitle !== undefined ? req.subtitle : reqOptions?.subtitle;
  const rawTag = req.tag !== undefined ? req.tag : reqOptions?.tag;
  const rawSilent = req.silent !== undefined ? req.silent : reqOptions?.silent;

  if (rawSubtitle !== undefined && rawSubtitle !== null && typeof rawSubtitle !== 'string') {
    return emptyResult(OFSN_ERR_INVALID_ARG);
  }
  if (rawTag !== undefined && rawTag !== null && typeof rawTag !== 'string') {
    return emptyResult(OFSN_ERR_INVALID_ARG);
  }
  if (rawSilent !== undefined && rawSilent !== null && typeof rawSilent !== 'boolean') {
    return emptyResult(OFSN_ERR_INVALID_ARG);
  }

  const titleBytes = utf8Encoder.encode(req.title);
  const bodyBytes = utf8Encoder.encode(req.body);
  const subtitleBytes = typeof rawSubtitle === 'string' ? utf8Encoder.encode(rawSubtitle) : null;
  const tagBytes = typeof rawTag === 'string' ? utf8Encoder.encode(rawTag) : null;

  if (
    titleBytes.byteLength > MAX_NOTIFICATION_TITLE_BYTES
    || bodyBytes.byteLength > MAX_NOTIFICATION_BODY_BYTES
    || (subtitleBytes !== null && subtitleBytes.byteLength > MAX_NOTIFICATION_SUBTITLE_BYTES)
    || (tagBytes !== null && tagBytes.byteLength > MAX_NOTIFICATION_TAG_BYTES)
  ) {
    return emptyResult(OFSN_PLATFORM_ERR_PAYLOAD_TOO_LARGE);
  }

  // 与 Core 严格对齐：title 非空且禁止控制字符；body 允许 \n/\r/\t 但禁止 NUL；subtitle/tag 禁止控制字符。
  if (titleBytes.byteLength === 0 || hasControlByte(titleBytes)) {
    return emptyResult(OFSN_ERR_INVALID_ARG);
  }
  if (bodyBytes.includes(0)) {
    return emptyResult(OFSN_ERR_INVALID_ARG);
  }
  if (subtitleBytes !== null && hasControlByte(subtitleBytes)) {
    return emptyResult(OFSN_ERR_INVALID_ARG);
  }
  if (tagBytes !== null && hasControlByte(tagBytes)) {
    return emptyResult(OFSN_ERR_INVALID_ARG);
  }

  const subtitle = (rawSubtitle ?? null) as string | null;
  const tag = (rawTag ?? null) as string | null;
  const silent = (rawSilent ?? null) as boolean | null;
  let notificationId: string | null = null;

  if (notificationAdapter !== undefined) {
    if (typeof notificationAdapter.send !== 'function') {
      return emptyResult(OFSN_PLATFORM_ERR_NOTIFICATION_UNAVAILABLE);
    }
    if (notificationAdapter.permission !== undefined && notificationAdapter.permission !== 'granted') {
      return emptyResult(OFSN_PLATFORM_ERR_NOTIFICATION_UNAVAILABLE);
    }
    try {
      const result = await notificationAdapter.send({
        title: req.title,
        body: req.body,
        subtitle,
        tag,
        silent,
      });
      if (typeof result === 'string') {
        notificationId = result;
      } else if (result && typeof result === 'object') {
        if (result.delivered === false) {
          return emptyResult(OFSN_PLATFORM_ERR_NOTIFICATION_UNAVAILABLE);
        }
        notificationId = typeof result.notificationId === 'string' ? result.notificationId : null;
      }
    } catch {
      return emptyResult(OFSN_PLATFORM_ERR_NOTIFICATION_UNAVAILABLE);
    }
  } else {
    const NotificationCtor = getGlobalPlatform().Notification;
    if (typeof NotificationCtor !== 'function' || NotificationCtor.permission !== 'granted') {
      return emptyResult(OFSN_PLATFORM_ERR_NOTIFICATION_UNAVAILABLE);
    }
    const nativeOptions: Record<string, unknown> = { body: req.body };
    if (tag !== null) nativeOptions.tag = tag;
    if (silent !== null) nativeOptions.silent = silent;
    try {
      new NotificationCtor(req.title, nativeOptions);
    } catch {
      return emptyResult(OFSN_PLATFORM_ERR_NOTIFICATION_UNAVAILABLE);
    }
  }

  // 键顺序严格按字母升序输出：delivered, notificationId, source。
  const responseJson = JSON.stringify({
    delivered: true,
    notificationId,
    source: OFSN_PLATFORM_SOURCE_WEB,
  });
  return { output: utf8Encoder.encode(responseJson), status: OFSN_OK };
}

/** 创建浏览器 Platform（Clipboard / Notification）deferred 请求分发器。 */
export function createBrowserPlatformDeferredDispatcher(
  options: BrowserPlatformProviderOptions = {},
): OfslDeferredDispatcher {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('browser platform provider options must be an object');
  }
  const clipboardAdapter = options.clipboard ?? options.browserHost?.clipboard;
  const notificationAdapter = options.notification ?? options.browserHost?.notification;

  return async (requestBytes: Uint8Array) => {
    if (!(requestBytes instanceof Uint8Array)) {
      return emptyResult(OFSN_ERR_INVALID_ARG);
    }
    if (isClipboardWriteBytesMagic(requestBytes)) {
      return handleClipboardWriteBytes(requestBytes.subarray(4), clipboardAdapter);
    }

    let parsed: unknown;
    try {
      parsed = parseStrictJson(requestBytes, {
        maxBytes: OFSL_SECURITY_LIMITS.structuredMaxBytes.hardMax.format,
        label: 'browserPlatformProvider',
      });
    } catch {
      return emptyResult(OFSN_ERR_INVALID_ARG);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return emptyResult(OFSN_ERR_INVALID_ARG);
    }

    const req = parsed as Record<string, unknown>;
    switch (req.op) {
      case 'clipboard.readText':
        return handleClipboardReadText(clipboardAdapter);
      case 'clipboard.writeText':
        return handleClipboardWriteText(req, clipboardAdapter);
      case 'clipboard.readBytes':
        return handleClipboardReadBytes(clipboardAdapter);
      case 'notification.send':
        return handleNotificationSend(req, notificationAdapter);
      default:
        return emptyResult(OFSN_ERR_INVALID_ARG);
    }
  };
}
