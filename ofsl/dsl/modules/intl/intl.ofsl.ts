// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1b-intl-and-language
/**
 * 国际化格式化、BCP-47 Locale 规范化、Unicode 安全审计与文本分段纯值契约单元（零 ICU4C，复用 libunicode + cctz，六端全支持）。
 * @ofsl.file.module ofsl.intl
 * @ofsl.file.idlModule intl
 * @ofsl.file.generated_core_anchor_namespace ofsl::intl
 * @ofsl.file.version 2.2.0
 * @ofsl.error INTL_INVALID_LOCALE 1
 * @ofsl.error INTL_INVALID_TIMEZONE 2
 * @ofsl.error INTL_INVALID_OPTIONS 3
 * @ofsl.error INTL_INVALID_UTF8 4
 * @ofsl.error INTL_LIMIT_EXCEEDED 5
 */

/**
 * Unicode 规范化形式枚举（映射至 ofsl_libunicode）。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner intl.IntlNormalizationForm
 */
export const enum IntlNormalizationForm {
  NFC = 1,
  NFD = 2,
  NFKC = 3,
  NFKD = 4,
}

/**
 * 数字本地化格式化样式枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner intl.IntlNumberStyle
 */
export const enum IntlNumberStyle {
  DECIMAL = 1,
  CURRENCY = 2,
  PERCENT = 3,
  COMPACT_SHORT = 4,
  COMPACT_LONG = 5,
}

/**
 * 日期时间本地化格式化样式枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner intl.IntlDateTimeStyle
 */
export const enum IntlDateTimeStyle {
  FULL = 1,
  LONG = 2,
  MEDIUM = 3,
  SHORT = 4,
  ISO8601 = 5,
}

/**
 * 相对时间单位枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner intl.IntlRelativeUnit
 */
export const enum IntlRelativeUnit {
  SECOND = 1,
  MINUTE = 2,
  HOUR = 3,
  DAY = 4,
  WEEK = 5,
  MONTH = 6,
  YEAR = 7,
}

/**
 * 列表本地化拼接风格枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner intl.IntlListStyle
 */
export const enum IntlListStyle {
  CONJUNCTION = 1,
  DISJUNCTION = 2,
  UNIT = 3,
}

/**
 * 复数规则类型枚举（基数 / 序数）。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner intl.IntlPluralType
 */
export const enum IntlPluralType {
  CARDINAL = 1,
  ORDINAL = 2,
}

/**
 * CLDR 复数分类结果枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner intl.IntlPluralCategory
 */
export const enum IntlPluralCategory {
  ZERO = 1,
  ONE = 2,
  TWO = 3,
  FEW = 4,
  MANY = 5,
  OTHER = 6,
}

/**
 * Collator 字符串排序敏感度枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner intl.IntlCollationSensitivity
 */
export const enum IntlCollationSensitivity {
  BASE = 1,
  ACCENT = 2,
  CASE = 3,
  VARIANT = 4,
}

/**
 * 文本边界分段粒度枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner intl.IntlSegmentGranularity
 */
export const enum IntlSegmentGranularity {
  GRAPHEME = 1,
  WORD = 2,
  SENTENCE = 3,
}

/**
 * BCP-47 Locale 解析与规范化结构。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner intl.CanonicalLocaleInfo
 */
export interface CanonicalLocaleInfo {
  tag: string;
  language: string;
  script: string | null;
  region: string | null;
  variants: string[];
}

/**
 * SEC-11 Unicode 安全审计结果（检测过长 UTF-8、孤立代理、BiDi 控制符、零宽混淆及 NFKC 归一差异）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner intl.UnicodeSecurityAuditResult
 */
export interface UnicodeSecurityAuditResult {
  safe: boolean;
  hasInvalidUtf8: boolean;
  hasBidiControl: boolean;
  hasZeroWidthChar: boolean;
  hasControlChar: boolean;
  hasNfkcChange: boolean;
  nfkcNormalized: string;
  findings: string[];
}

/**
 * 数字格式化选项。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner intl.NumberFormatOptions
 */
export interface NumberFormatOptions {
  style: IntlNumberStyle;
  currency: string | null;
  useGrouping: boolean;
  minimumFractionDigits: uint32 | null;
  maximumFractionDigits: uint32 | null;
}

/**
 * 日期时间格式化选项（基于 ofsl_cctz 内嵌 IANA tzdata）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner intl.DateTimeFormatOptions
 */
export interface DateTimeFormatOptions {
  timeZone: string | null;
  dateStyle: IntlDateTimeStyle | null;
  timeStyle: IntlDateTimeStyle | null;
  hour12: boolean | null;
}

/**
 * 相对时间格式化选项。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner intl.RelativeTimeFormatOptions
 */
export interface RelativeTimeFormatOptions {
  numericAlways: boolean;
  shortStyle: boolean;
}

/**
 * Collator 字符串比较选项。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner intl.CollatorOptions
 */
export interface CollatorOptions {
  sensitivity: IntlCollationSensitivity;
  numeric: boolean;
  ignorePunctuation: boolean;
}

/**
 * 单个文本分段条目。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner intl.TextSegmentItem
 */
export interface TextSegmentItem {
  segment: string;
  byteIndex: uint32;
  byteLength: uint32;
  isWordLike: boolean;
}

/**
 * 零宿主依赖、六端同源纯值国际化服务（基于 ofsl_libunicode + ofsl_cctz + 轻量内置 CLDR 表）。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class Intl {
  /**
   * 解析并规范化 BCP-47 Locale 标签（输入长度上限 128 字节）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner intl.Intl
   * @ofsl.public_subject intl_locale
   * @ofsl.public_verb normalize
   * @ofsl.c_symbol ofsn_intl_locale_normalize
   * @ofsl.public_method canonicalizeLocale
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INTL_INVALID_LOCALE,INTL_LIMIT_EXCEEDED
   */
  abstract canonicalizeLocale(locale: string): CanonicalLocaleInfo;

  /**
   * 使用 ofsl_libunicode 执行 Unicode 规范化（NFC / NFD / NFKC / NFKD）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner intl.Intl
   * @ofsl.public_subject intl_unicode
   * @ofsl.public_verb normalize
   * @ofsl.c_symbol ofsn_intl_unicode_normalize
   * @ofsl.public_method normalize
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INTL_INVALID_UTF8,INTL_INVALID_OPTIONS,INTL_LIMIT_EXCEEDED
   */
  abstract normalize(text: string, form: IntlNormalizationForm): string;

  /**
   * 对原始字节执行 SEC-11 Unicode 安全审计（检测过长 UTF-8、孤立代理、BiDi 控制符、零宽混淆与 NFKC 变化）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner intl.Intl
   * @ofsl.public_subject intl_unicode_security
   * @ofsl.public_verb inspect
   * @ofsl.c_symbol ofsn_intl_unicode_security_inspect
   * @ofsl.public_method auditUnicodeSecurity
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INTL_LIMIT_EXCEEDED
   */
  abstract auditUnicodeSecurity(rawBytes: Uint8Array): UnicodeSecurityAuditResult;

  /**
   * 剥离文本中的 BiDi 双向控制字符（U+202A..U+202E、U+2066..U+2069、U+200E、U+200F、U+061C）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner intl.Intl
   * @ofsl.public_subject intl_bidi_controls
   * @ofsl.public_verb trim
   * @ofsl.c_symbol ofsn_intl_bidi_controls_trim
   * @ofsl.public_method stripBidiControls
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INTL_INVALID_UTF8,INTL_LIMIT_EXCEEDED
   */
  abstract stripBidiControls(text: string): string;

  /**
   * 按指定 Locale 与样式格式化数字（千分位、小数位、货币、百分比与紧凑格式）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner intl.Intl
   * @ofsl.public_subject intl_number
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_intl_number_format
   * @ofsl.public_method formatNumber
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INTL_INVALID_LOCALE,INTL_INVALID_OPTIONS
   */
  abstract formatNumber(value: float64, locale: string, options: NumberFormatOptions | null): string;

  /**
   * 基于 ofsl_cctz 内嵌 IANA 时区表与轻量 CLDR 规则本地化格式化 Unix 毫秒时间戳。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner intl.Intl
   * @ofsl.public_subject intl_datetime
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_intl_datetime_format
   * @ofsl.public_method formatDateTime
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INTL_INVALID_LOCALE,INTL_INVALID_TIMEZONE,INTL_INVALID_OPTIONS
   */
  abstract formatDateTime(unixEpochMs: int64, locale: string, options: DateTimeFormatOptions | null): string;

  /**
   * 按指定 Locale 与时间单位格式化相对时间表述。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner intl.Intl
   * @ofsl.public_subject intl_relative_time
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_intl_relative_time_format
   * @ofsl.public_method formatRelativeTime
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INTL_INVALID_LOCALE,INTL_INVALID_OPTIONS
   */
  abstract formatRelativeTime(
    value: int64,
    unit: IntlRelativeUnit,
    locale: string,
    options: RelativeTimeFormatOptions | null,
  ): string;

  /**
   * 按指定 Locale 与并列/析取/单位风格格式化字符串列表。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner intl.Intl
   * @ofsl.public_subject intl_list
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_intl_list_format
   * @ofsl.public_method formatList
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INTL_INVALID_LOCALE,INTL_INVALID_OPTIONS,INTL_LIMIT_EXCEEDED
   */
  abstract formatList(items: string[], locale: string, style: IntlListStyle): string;

  /**
   * 根据 CLDR 基数/序数规则选择数字对应的复数分类。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner intl.Intl
   * @ofsl.public_subject intl_plural_rule
   * @ofsl.public_verb resolve
   * @ofsl.c_symbol ofsn_intl_plural_rule_resolve
   * @ofsl.public_method selectPluralRule
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INTL_INVALID_LOCALE,INTL_INVALID_OPTIONS
   */
  abstract selectPluralRule(value: float64, locale: string, pluralType: IntlPluralType): IntlPluralCategory;

  /**
   * 按 Collator 选项比较两个 UTF-8 字符串（返回 -1、0 或 1），支持敏感度、自然数字序与忽略标点。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner intl.Intl
   * @ofsl.public_subject intl_string
   * @ofsl.public_verb compare
   * @ofsl.c_symbol ofsn_intl_string_compare
   * @ofsl.public_method compareStrings
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INTL_INVALID_LOCALE,INTL_INVALID_UTF8,INTL_INVALID_OPTIONS
   */
  abstract compareStrings(
    left: string,
    right: string,
    locale: string,
    options: CollatorOptions | null,
  ): int32;

  /**
   * 按字素簇、词或句子边界对 UTF-8 文本执行分段。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner intl.Intl
   * @ofsl.public_subject intl_text_segments
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_intl_text_segments_parse
   * @ofsl.public_method segmentText
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INTL_INVALID_LOCALE,INTL_INVALID_UTF8,INTL_INVALID_OPTIONS,INTL_LIMIT_EXCEEDED
   */
  abstract segmentText(
    text: string,
    locale: string,
    granularity: IntlSegmentGranularity,
  ): TextSegmentItem[];
}
