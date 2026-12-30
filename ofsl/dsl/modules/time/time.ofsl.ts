// @aiep ofsl-ofstd-v0-5-0-time-random-plan#feature/duration-instant
// @aiep ofsl-ofstd-v0-5-0-time-random-plan#feature/clock-provider
/**
 * @ofsl.file.module ofsl.time
 * @ofsl.file.idlModule time
 * @ofsl.file.generated_core_anchor_namespace ofsl::time
 * @ofsl.file.version 2.0.0
 */

/**
 * @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner time.ClockKind
 */
export const enum ClockKind {
  WALL = 1,
  MONOTONIC = 2,
}

/**
 * @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner time.TimeUnit
 */
export const enum TimeUnit {
  SECOND = 1,
  MILLISECOND = 2,
  MICROSECOND = 3,
  NANOSECOND = 4,
}

/**
 * @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner time.TimeRounding
 */
export const enum TimeRounding {
  TOWARD_ZERO = 1,
  FLOOR = 2,
  CEILING = 3,
  EXACT = 4,
}

/**

 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner time.Duration
 */
export interface Duration {
  seconds: int64;
  nanoseconds: int32;
}

/**

 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner time.Instant
 */
export interface Instant {
  kind: ClockKind;
  seconds: int64;
  nanoseconds: int32;
  domainHi: uint64;
  domainLo: uint64;
}

/**

 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner time.ClockInfo
 */
export interface ClockInfo {
  supported: boolean;
  resolution: Duration;
  version: uint64;
}

/**
 * 夏令时跳时或回拨歧义消解策略。
 *
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner time.TimeZoneDisambiguation
 */
export const enum TimeZoneDisambiguation {
  COMPATIBLE = 1,
  EARLIEST = 2,
  LATEST = 3,
  REJECT = 4,
}

/**
 * 含 IANA 时区偏移与历法字段的公历日期时间值类型。
 *
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner time.DateTime
 */
export interface DateTime {
  year: int32;
  month: int32;
  day: int32;
  hour: int32;
  minute: int32;
  second: int32;
  nanosecond: int32;
  offsetSeconds: int32;
  weekday: int32;
  dayOfYear: int32;
  isDst: boolean;
  abbreviation: string;
}

/**
 * 指定时刻下 IANA 时区的偏移、夏令时与缩写信息。
 *
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner time.TimeZoneInfo
 */
export interface TimeZoneInfo {
  name: string;
  offsetSeconds: int32;
  isDst: boolean;
  abbreviation: string;
}

/**
 * ISO 8601 Duration（如 P1Y2M3DT4H5M6.5S / P2W）结构化分量。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner time.IsoDurationParts
 */
export interface IsoDurationParts {
  negative: boolean;
  years: uint32;
  months: uint32;
  weeks: uint32;
  days: uint32;
  hours: uint32;
  minutes: uint32;
  seconds: uint64;
  nanoseconds: uint32;
}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class Time {
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Duration
   * @ofsl.public_subject duration
   * @ofsl.public_verb normalize
   * @ofsl.c_symbol ofsn_duration_normalize
   * @ofsl.public_method normalize
   * @ofsl.generated_core_anchor ofsl::time::durationNormalize
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract durationNormalize(value: Duration): Duration;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Duration
   * @ofsl.public_subject duration
   * @ofsl.public_verb compare
   * @ofsl.c_symbol ofsn_duration_compare
   * @ofsl.public_method compare
   * @ofsl.generated_core_anchor ofsl::time::durationCompare
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract durationCompare(left: Duration, right: Duration): int32;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Duration
   * @ofsl.public_subject duration
   * @ofsl.public_verb add
   * @ofsl.c_symbol ofsn_duration_add
   * @ofsl.public_method add
   * @ofsl.generated_core_anchor ofsl::time::durationAdd
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract durationAdd(left: Duration, right: Duration): Duration;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Duration
   * @ofsl.public_subject duration
   * @ofsl.public_verb subtract
   * @ofsl.c_symbol ofsn_duration_subtract
   * @ofsl.public_method subtract
   * @ofsl.generated_core_anchor ofsl::time::durationSubtract
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract durationSubtract(left: Duration, right: Duration): Duration;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Duration
   * @ofsl.public_subject duration
   * @ofsl.public_verb convert
   * @ofsl.c_symbol ofsn_duration_convert
   * @ofsl.public_method convert
   * @ofsl.generated_core_anchor ofsl::time::durationConvert
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract durationConvert(value: Duration, unit: TimeUnit, rounding: TimeRounding): int64;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Instant
   * @ofsl.public_subject instant
   * @ofsl.public_verb compare
   * @ofsl.c_symbol ofsn_instant_compare
   * @ofsl.public_method compare
   * @ofsl.generated_core_anchor ofsl::time::instantCompare
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract instantCompare(left: Instant, right: Instant): int32;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Instant
   * @ofsl.public_subject instant
   * @ofsl.public_verb add
   * @ofsl.c_symbol ofsn_instant_add
   * @ofsl.public_method add
   * @ofsl.generated_core_anchor ofsl::time::instantAddDuration
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract instantAddDuration(instant: Instant, duration: Duration): Instant;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Instant
   * @ofsl.public_subject instant
   * @ofsl.public_verb subtract
   * @ofsl.c_symbol ofsn_instant_subtract
   * @ofsl.public_method subtract
   * @ofsl.generated_core_anchor ofsl::time::instantSubtractDuration
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract instantSubtractDuration(instant: Instant, duration: Duration): Instant;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Instant
   * @ofsl.public_subject instant
   * @ofsl.public_verb difference
   * @ofsl.c_symbol ofsn_instant_difference
   * @ofsl.public_method difference
   * @ofsl.generated_core_anchor ofsl::time::instantDifference
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract instantDifference(left: Instant, right: Instant): Duration;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Clock
   * @ofsl.public_subject clock
   * @ofsl.public_verb now
   * @ofsl.c_symbol ofsn_clock_now
   * @ofsl.public_method now
   * @ofsl.generated_core_anchor ofsl::time::clockGetTime
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract clockGetTime(kind: ClockKind): Instant;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Clock
   * @ofsl.public_subject clock
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_clock_info
   * @ofsl.public_method info
   * @ofsl.generated_core_anchor ofsl::time::clockGetInfo
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract clockGetInfo(kind: ClockKind): ClockInfo;

/**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Instant
   * @ofsl.public_subject instant_iso8601
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_instant_iso8601_format
   * @ofsl.public_method toIso8601
   * @ofsl.generated_core_anchor ofsl::time::instantFormatIso8601
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract instantFormatIso8601(instant: Instant): string;

/**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Instant
   * @ofsl.public_subject instant_iso8601
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_instant_iso8601_parse
   * @ofsl.public_method fromIso8601
   * @ofsl.generated_core_anchor ofsl::time::instantParseIso8601
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract instantParseIso8601(text: string): Instant;

  /**
   * 判断公历年份是否为闰年。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Calendar
   * @ofsl.public_subject calendar_leap_year
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_calendar_leap_year_query
   * @ofsl.public_method isLeapYear
   * @ofsl.generated_core_anchor ofsl::time::calendarIsLeapYear
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract calendarIsLeapYear(year: int32): boolean;

  /**
   * 查询指定公历年月包含的天数（28-31）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Calendar
   * @ofsl.public_subject calendar_days_in_month
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_calendar_days_in_month_query
   * @ofsl.public_method daysInMonth
   * @ofsl.generated_core_anchor ofsl::time::calendarDaysInMonth
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract calendarDaysInMonth(year: int32, month: int32): int32;

  /**
   * 将 WALL Instant 按指定 IANA 时区转换为公历 DateTime 字段。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Calendar
   * @ofsl.public_subject calendar_date_time
   * @ofsl.public_verb convert
   * @ofsl.c_symbol ofsn_calendar_date_time_convert
   * @ofsl.public_method fromInstant
   * @ofsl.generated_core_anchor ofsl::time::calendarFromInstant
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract calendarFromInstant(instant: Instant, timeZone: string): DateTime;

  /**
   * 将指定 IANA 时区的公历日期时间按歧义消解策略转换为 WALL Instant。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Calendar
   * @ofsl.public_subject calendar_instant
   * @ofsl.public_verb resolve
   * @ofsl.c_symbol ofsn_calendar_instant_resolve
   * @ofsl.public_method toInstant
   * @ofsl.generated_core_anchor ofsl::time::calendarToInstant
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract calendarToInstant(
    year: int32,
    month: int32,
    day: int32,
    hour: int32,
    minute: int32,
    second: int32,
    nanosecond: int32,
    timeZone: string,
    disambiguation: TimeZoneDisambiguation,
  ): Instant;

  /**
   * 将 WALL Instant 按指定 IANA 时区格式化为 RFC-3339 文本。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Calendar
   * @ofsl.public_subject calendar_rfc3339
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_calendar_rfc3339_format
   * @ofsl.public_method formatRfc3339
   * @ofsl.generated_core_anchor ofsl::time::calendarFormatRfc3339
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract calendarFormatRfc3339(instant: Instant, timeZone: string): string;

  /**
   * 解析 RFC-3339 日期时间文本为 WALL Instant。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Calendar
   * @ofsl.public_subject calendar_rfc3339
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_calendar_rfc3339_parse
   * @ofsl.public_method parseRfc3339
   * @ofsl.generated_core_anchor ofsl::time::calendarParseRfc3339
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract calendarParseRfc3339(text: string): Instant;

  /**
   * 查询指定 IANA 时区在给定 WALL Instant 处的偏移、DST 与缩写信息。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.TimeZone
   * @ofsl.public_subject time_zone
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_time_zone_info
   * @ofsl.public_method info
   * @ofsl.generated_core_anchor ofsl::time::timeZoneInfo
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract timeZoneInfo(timeZone: string, instant: Instant): TimeZoneInfo;

  /**
   * 列出嵌入式 IANA tzdata 支持的全部时区名（升序）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.TimeZone
   * @ofsl.public_subject time_zone
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_time_zone_list
   * @ofsl.public_method listZones
   * @ofsl.generated_core_anchor ofsl::time::timeZoneList
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract timeZoneList(): string[];

  /**
   * 判断指定 IANA 时区名是否存在于嵌入式 tzdata 中。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.TimeZone
   * @ofsl.public_subject time_zone
   * @ofsl.public_verb exists
   * @ofsl.c_symbol ofsn_time_zone_exists
   * @ofsl.public_method isValid
   * @ofsl.generated_core_anchor ofsl::time::timeZoneExists
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract timeZoneExists(timeZone: string): boolean;

  /**
   * 按公历月份算术偏移 UTC ISO-8601 日期时间字符串（月末溢出按目标月最后一天钳制，如 1/31 + 1月 -> 2/28 或 2/29）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Calendar
   * @ofsl.public_subject calendar_months
   * @ofsl.public_verb add
   * @ofsl.c_symbol ofsn_calendar_months_add
   * @ofsl.public_method addMonths
   * @ofsl.generated_core_anchor ofsl::time::calendarAddMonths
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract calendarAddMonths(isoDateTimeUtc: string, deltaMonths: int32): string;

  /**
   * 按公历年份算术偏移 UTC ISO-8601 日期时间字符串（闰日 2/29 落至平年时钳制为 2/28）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Calendar
   * @ofsl.public_subject calendar_years
   * @ofsl.public_verb add
   * @ofsl.c_symbol ofsn_calendar_years_add
   * @ofsl.public_method addYears
   * @ofsl.generated_core_anchor ofsl::time::calendarAddYears
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract calendarAddYears(isoDateTimeUtc: string, deltaYears: int32): string;

  /**
   * 解析标准 ISO 8601 Duration 字符串为结构化分量。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Duration
   * @ofsl.public_subject iso_duration
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_iso_duration_parse
   * @ofsl.public_method parseIso
   * @ofsl.generated_core_anchor ofsl::time::isoDurationParse
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract isoDurationParse(durationText: string): IsoDurationParts;

  /**
   * 将结构化分量格式化为规范 ISO 8601 Duration 字符串。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner time.Duration
   * @ofsl.public_subject iso_duration
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_iso_duration_format
   * @ofsl.public_method formatIso
   * @ofsl.generated_core_anchor ofsl::time::isoDurationFormat
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract isoDurationFormat(parts: IsoDurationParts): string;
}
