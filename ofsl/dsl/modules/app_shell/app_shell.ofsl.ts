// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
/**
 * @ofsl.file.module ofsl.app_shell
 * @ofsl.file.idlModule app_shell
 * @ofsl.file.generated_core_anchor_namespace ofsl::app_shell
 * @ofsl.file.version 2.2.0
 * @ofsl.error PAYLOAD_TOO_LARGE 1
 * @ofsl.error CLIPBOARD_UNAVAILABLE 2
 * @ofsl.error NOTIFICATION_UNAVAILABLE 3
 * @ofsl.error URI_SCHEME_DENIED 4
 * @ofsl.error LAUNCH_FAILED 5
 * @ofsl.error HEADLESS_SESSION 6
 * @ofsl.error FOCUS_REQUIRED 7
 * @ofsl.permission_definition {"id":"app_shell.clipboard.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"app_shell.clipboard.write","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"app_shell.notification.send","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"app_shell.shell.open","kind":"assignable_action"}
 */

import type { Source } from '../platform/platform.ofsl-types';

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_shell.NotificationOptions
 */
export interface NotificationOptions {
  subtitle: string | null;
  tag: string | null;
  silent: boolean | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_shell.NotificationSendResult
 */
export interface NotificationSendResult {
  delivered: boolean;
  source: Source;
  notificationId: string | null;
}

/**
 * 剪贴板数据格式类别枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_shell.ClipboardFormatKind
 */
export const enum ClipboardFormatKind {
  PLAIN_TEXT = 1,
  HTML = 2,
  BYTES = 3,
  IMAGE_PNG = 4,
  URI_LIST = 5,
  OTHER = 6,
}

/**
 * 当前剪贴板可用格式摘要。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_shell.ClipboardFormatsResult
 */
export interface ClipboardFormatsResult {
  formats: ClipboardFormatKind[];
  mimeTypes: string[];
  hasText: boolean;
  hasHtml: boolean;
  hasBytes: boolean;
}

/**
 * 富剪贴板 HTML 读写安全选项（默认 maxBytes <= 4 MiB，强制经 Layer 0 HTML 白名单净化）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_shell.ClipboardHtmlOptions
 */
export interface ClipboardHtmlOptions {
  maxBytes: uint32 | null;
  requireForegroundFocus: boolean | null;
  stripExternalImages: boolean | null;
}

/**
 * 富剪贴板 HTML 净化写入结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_shell.ClipboardHtmlWriteResult
 */
export interface ClipboardHtmlWriteResult {
  writtenBytes: uint32;
  sanitized: boolean;
  strippedNodes: uint32;
  wrotePlainTextFallback: boolean;
}

/**
 * 富剪贴板 HTML 净化读取结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_shell.ClipboardHtmlReadResult
 */
export interface ClipboardHtmlReadResult {
  html: string | null;
  plainTextFallback: string | null;
  sanitized: boolean;
  strippedNodes: uint32;
  source: Source;
}

/**
 * 桌面与宿主应用壳交互契约单元（剪贴板、系统通知、受控外部 URI 打开）。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端仅在用户手势或授权下受限支持剪贴板与通知，禁止唤起外部 URI" android=unsupported android_reason="Android 剪贴板、通知与外部 URI 需宿主 JNI 桥接，未接入时统一返回不支持" ios=unsupported ios_reason="iOS 剪贴板、通知与外部 URI 需宿主 Cocoa/UIKit 桥接，未接入时统一返回不支持"
 */
export default abstract class AppShell {
  /**
   * @ofsl.async true
   * @ofsl.deferred true
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner app_shell.Clipboard
   * @ofsl.public_subject clipboard_text
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_clipboard_text_get
   * @ofsl.public_method readText
   * @ofsl.async_public_method readTextAsync
   * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="仅用户手势下受限支持 Clipboard API" android=unsupported android_reason="Android 剪贴板需宿主 ClipboardManager JNI 桥接，未接入时返回不支持" ios=unsupported ios_reason="iOS 剪贴板需宿主 UIPasteboard 桥接，未接入时返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires app_shell.clipboard.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws PAYLOAD_TOO_LARGE,CLIPBOARD_UNAVAILABLE,HEADLESS_SESSION
   */
  abstract clipboardReadText(): string | null;

  /**
   * @ofsl.async true
   * @ofsl.deferred true
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner app_shell.Clipboard
   * @ofsl.public_subject clipboard_text
   * @ofsl.public_verb set
   * @ofsl.c_symbol ofsn_clipboard_text_set
   * @ofsl.public_method writeText
   * @ofsl.async_public_method writeTextAsync
   * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="仅用户手势下受限支持 Clipboard API" android=unsupported android_reason="Android 剪贴板需宿主 ClipboardManager JNI 桥接，未接入时返回不支持" ios=unsupported ios_reason="iOS 剪贴板需宿主 UIPasteboard 桥接，未接入时返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires app_shell.clipboard.write
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws PAYLOAD_TOO_LARGE,CLIPBOARD_UNAVAILABLE,HEADLESS_SESSION
   */
  abstract clipboardWriteText(text: string): void;

  /**
   * @ofsl.async true
   * @ofsl.deferred true
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner app_shell.Clipboard
   * @ofsl.public_subject clipboard_bytes
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_clipboard_bytes_get
   * @ofsl.public_method readBytes
   * @ofsl.async_public_method readBytesAsync
   * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="仅用户手势下受限支持 Clipboard API" android=unsupported android_reason="Android 剪贴板需宿主 ClipboardManager JNI 桥接，未接入时返回不支持" ios=unsupported ios_reason="iOS 剪贴板需宿主 UIPasteboard 桥接，未接入时返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires app_shell.clipboard.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws PAYLOAD_TOO_LARGE,CLIPBOARD_UNAVAILABLE,HEADLESS_SESSION
   */
  abstract clipboardReadBytes(): bytes | null;

  /**
   * @ofsl.async true
   * @ofsl.deferred true
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner app_shell.Clipboard
   * @ofsl.public_subject clipboard_bytes
   * @ofsl.public_verb set
   * @ofsl.c_symbol ofsn_clipboard_bytes_set
   * @ofsl.public_method writeBytes
   * @ofsl.async_public_method writeBytesAsync
   * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="仅用户手势下受限支持 Clipboard API" android=unsupported android_reason="Android 剪贴板需宿主 ClipboardManager JNI 桥接，未接入时返回不支持" ios=unsupported ios_reason="iOS 剪贴板需宿主 UIPasteboard 桥接，未接入时返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires app_shell.clipboard.write
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws PAYLOAD_TOO_LARGE,CLIPBOARD_UNAVAILABLE,HEADLESS_SESSION
   */
  abstract clipboardWriteBytes(data: bytes): void;

  /**
   * 枚举当前系统剪贴板可用数据格式与 MIME 类型列表。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner app_shell.Clipboard
   * @ofsl.public_subject clipboard_formats
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_clipboard_formats_list
   * @ofsl.public_method listFormats
   * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端仅在用户手势授权下受限返回 ClipboardItem 类型摘要" android=unsupported android_reason="Android 剪贴板格式枚举需宿主 ClipboardManager JNI 桥接，未接入时返回不支持" ios=unsupported ios_reason="iOS 剪贴板格式枚举需宿主 UIPasteboard 桥接，未接入时返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires app_shell.clipboard.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws CLIPBOARD_UNAVAILABLE,HEADLESS_SESSION
   */
  abstract clipboardListFormats(): ClipboardFormatsResult;

  /**
   * 经 Layer 0 HTML 白名单净化器清洗后向系统剪贴板写入 HTML（可选纯文本回退，限 <= 4 MiB 且核验前台焦点）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner app_shell.Clipboard
   * @ofsl.public_subject clipboard_html
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_clipboard_html_write
   * @ofsl.public_method writeHtml
   * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端仅在用户手势下经净化后受限写入 Clipboard HTML" android=unsupported android_reason="Android 富剪贴板写入需宿主 ClipboardManager JNI 桥接，未接入时返回不支持" ios=unsupported ios_reason="iOS 富剪贴板写入需宿主 UIPasteboard 桥接，未接入时返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires app_shell.clipboard.write
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws PAYLOAD_TOO_LARGE,CLIPBOARD_UNAVAILABLE,HEADLESS_SESSION,FOCUS_REQUIRED
   */
  abstract clipboardWriteHtml(html: string, plainTextFallback: string | null, options: ClipboardHtmlOptions | null): ClipboardHtmlWriteResult;

  /**
   * 读取系统剪贴板 HTML 内容并强制经 Layer 0 HTML 白名单净化器清洗后返回。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner app_shell.Clipboard
   * @ofsl.public_subject clipboard_html
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_clipboard_html_read
   * @ofsl.public_method readHtml
   * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端仅在用户手势下受限读取并净化 Clipboard HTML" android=unsupported android_reason="Android 富剪贴板读取需宿主 ClipboardManager JNI 桥接，未接入时返回不支持" ios=unsupported ios_reason="iOS 富剪贴板读取需宿主 UIPasteboard 桥接，未接入时返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires app_shell.clipboard.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws PAYLOAD_TOO_LARGE,CLIPBOARD_UNAVAILABLE,HEADLESS_SESSION,FOCUS_REQUIRED
   */
  abstract clipboardReadHtml(options: ClipboardHtmlOptions | null): ClipboardHtmlReadResult;

  /**
   * @ofsl.async true
   * @ofsl.deferred true
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner app_shell.Notification
   * @ofsl.public_subject notification
   * @ofsl.public_verb post
   * @ofsl.c_symbol ofsn_notification_post
   * @ofsl.public_method send
   * @ofsl.async_public_method sendAsync
   * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="依赖浏览器 Notification 权限且缺原生动作" android=unsupported android_reason="Android 通知需宿主 NotificationManager JNI 桥接，未接入时返回不支持" ios=unsupported ios_reason="iOS 通知需宿主 UserNotifications 桥接，未接入时返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires app_shell.notification.send
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws PAYLOAD_TOO_LARGE,NOTIFICATION_UNAVAILABLE,HEADLESS_SESSION
   */
  abstract notificationSend(title: string, body: string, options: NotificationOptions | null): NotificationSendResult;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner app_shell.ShellOpen
   * @ofsl.public_subject shell_uri
   * @ofsl.public_verb open
   * @ofsl.c_symbol ofsn_shell_uri_open
   * @ofsl.public_method openUri
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器禁从库层唤起外部程序" android=unsupported android_reason="Android 外部 URI 打开需宿主 Intent JNI 桥接，未接入时返回不支持" ios=unsupported ios_reason="iOS 外部 URI 打开需宿主 UIApplication 桥接，未接入时返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires app_shell.shell.open
   * @ofsl.authorization_route managed_r1
   * @ofsl.throws PAYLOAD_TOO_LARGE,URI_SCHEME_DENIED,LAUNCH_FAILED,HEADLESS_SESSION
   */
  abstract shellOpenUri(uri: string): void;
}
