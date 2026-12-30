// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
/**
 * 跨 platform / secret_store / app_shell / hardware 四单元共享的纯查询元信息与枚举定义。
 */

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.QueryOptions
 */
export interface QueryOptions {
  maxAgeMs: uint32;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.ListOptions
 */
export interface ListOptions {
  query: QueryOptions | null;
  maxItems: uint32;
}

/**
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.DeviceCategory
 */
export const enum DeviceCategory {
  CPU = 1,
  RAM = 2,
  GPU = 3,
  DISPLAY = 4,
  DISK = 5,
  NETWORK = 6,
  INPUT = 7,
  AUDIO = 8,
  CAMERA = 9,
  SENSOR = 10,
  POWER = 11,
  BATTERY = 12,
  OTHER = 13,
}

/**
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.Source
 */
export const enum Source {
  WINDOWS = 1,
  LINUX = 2,
  MACOS = 3,
  IOS = 4,
  ANDROID = 5,
  WEB = 6,
  UNKNOWN = 7,
}

/**
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.Visibility
 */
export const enum Visibility {
  PUBLIC = 1,
  AUTHORIZED = 2,
  REDACTED = 3,
  UNAVAILABLE = 4,
}

/**
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.Coverage
 */
export const enum Coverage {
  COMPLETE = 1,
  PARTIAL = 2,
}

/**
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.IssueReason
 */
export const enum IssueReason {
  UNSUPPORTED = 1,
  PERMISSION_REQUIRED = 2,
  REDACTED = 3,
  OS_ERROR = 4,
  PARTIAL = 5,
  STALE_REJECTED = 6,
  INVALID_SOURCE = 7,
}

/**
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.IssueSeverity
 */
export const enum IssueSeverity {
  INFO = 1,
  WARNING = 2,
  ERROR = 3,
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.FieldIssue
 */
export interface FieldIssue {
  field: string;
  code: int32;
  reason: IssueReason;
  severity: IssueSeverity;
  message: string;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.PlatformQueryMeta
 */
export interface PlatformQueryMeta {
  source: Source;
  visibility: Visibility;
  observedAtUtc: string;
  ageMs: uint32;
  coverage: Coverage;
  issues: FieldIssue[];
}
