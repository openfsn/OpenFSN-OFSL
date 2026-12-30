/* 由 OFSL Generator 自动生成的 time 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for time. */
#ifndef OFSN_TIME_H
#define OFSN_TIME_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif




typedef int32_t ofsn_time_clock_kind_t;
#define OFSN_TIME_CLOCK_KIND_WALL (1)
#define OFSN_TIME_CLOCK_KIND_MONOTONIC (2)


typedef int32_t ofsn_time_time_rounding_t;
#define OFSN_TIME_TIME_ROUNDING_TOWARD_ZERO (1)
#define OFSN_TIME_TIME_ROUNDING_FLOOR (2)
#define OFSN_TIME_TIME_ROUNDING_CEILING (3)
#define OFSN_TIME_TIME_ROUNDING_EXACT (4)


typedef int32_t ofsn_time_time_unit_t;
#define OFSN_TIME_TIME_UNIT_SECOND (1)
#define OFSN_TIME_TIME_UNIT_MILLISECOND (2)
#define OFSN_TIME_TIME_UNIT_MICROSECOND (3)
#define OFSN_TIME_TIME_UNIT_NANOSECOND (4)


typedef int32_t ofsn_time_time_zone_disambiguation_t;
#define OFSN_TIME_TIME_ZONE_DISAMBIGUATION_COMPATIBLE (1)
#define OFSN_TIME_TIME_ZONE_DISAMBIGUATION_EARLIEST (2)
#define OFSN_TIME_TIME_ZONE_DISAMBIGUATION_LATEST (3)
#define OFSN_TIME_TIME_ZONE_DISAMBIGUATION_REJECT (4)





ofsn_status_t ofsn_duration_normalize(const uint8_t* value, uint64_t value_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_duration_compare(const uint8_t* left, uint64_t left_len, const uint8_t* right, uint64_t right_len, int32_t* out_value);

ofsn_status_t ofsn_duration_add(const uint8_t* left, uint64_t left_len, const uint8_t* right, uint64_t right_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_duration_subtract(const uint8_t* left, uint64_t left_len, const uint8_t* right, uint64_t right_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_duration_convert(const uint8_t* value, uint64_t value_len, ofsn_time_time_unit_t unit, ofsn_time_time_rounding_t rounding, int64_t* out_value);

ofsn_status_t ofsn_instant_compare(const uint8_t* left, uint64_t left_len, const uint8_t* right, uint64_t right_len, int32_t* out_value);

ofsn_status_t ofsn_instant_add(const uint8_t* instant, uint64_t instant_len, const uint8_t* duration, uint64_t duration_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_instant_subtract(const uint8_t* instant, uint64_t instant_len, const uint8_t* duration, uint64_t duration_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_instant_difference(const uint8_t* left, uint64_t left_len, const uint8_t* right, uint64_t right_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_clock_now(ofsn_time_clock_kind_t kind, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_clock_info(ofsn_time_clock_kind_t kind, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_instant_iso8601_format(const uint8_t* instant, uint64_t instant_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_instant_iso8601_parse(const char* text, uint64_t text_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_calendar_leap_year_query(int32_t year, int32_t* out_value);

ofsn_status_t ofsn_calendar_days_in_month_query(int32_t year, int32_t month, int32_t* out_value);

ofsn_status_t ofsn_calendar_date_time_convert(const uint8_t* instant, uint64_t instant_len, const char* time_zone, uint64_t time_zone_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_calendar_instant_resolve(int32_t year, int32_t month, int32_t day, int32_t hour, int32_t minute, int32_t second, int32_t nanosecond, const char* time_zone, uint64_t time_zone_len, ofsn_time_time_zone_disambiguation_t disambiguation, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_calendar_rfc3339_format(const uint8_t* instant, uint64_t instant_len, const char* time_zone, uint64_t time_zone_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_calendar_rfc3339_parse(const char* text, uint64_t text_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_time_zone_info(const char* time_zone, uint64_t time_zone_len, const uint8_t* instant, uint64_t instant_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_time_zone_list(uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_time_zone_exists(const char* time_zone, uint64_t time_zone_len, int32_t* out_value);

ofsn_status_t ofsn_calendar_months_add(const char* iso_date_time_utc, uint64_t iso_date_time_utc_len, int32_t delta_months, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_calendar_years_add(const char* iso_date_time_utc, uint64_t iso_date_time_utc_len, int32_t delta_years, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_iso_duration_parse(const char* duration_text, uint64_t duration_text_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_iso_duration_format(const uint8_t* parts, uint64_t parts_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_TIME_H */
