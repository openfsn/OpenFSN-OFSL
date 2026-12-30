/* 由 OFSL Generator 自动生成的 intl 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for intl. */
#ifndef OFSN_INTL_H
#define OFSN_INTL_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif




typedef int32_t ofsn_intl_intl_collation_sensitivity_t;
#define OFSN_INTL_INTL_COLLATION_SENSITIVITY_BASE (1)
#define OFSN_INTL_INTL_COLLATION_SENSITIVITY_ACCENT (2)
#define OFSN_INTL_INTL_COLLATION_SENSITIVITY_CASE (3)
#define OFSN_INTL_INTL_COLLATION_SENSITIVITY_VARIANT (4)


typedef int32_t ofsn_intl_intl_date_time_style_t;
#define OFSN_INTL_INTL_DATE_TIME_STYLE_FULL (1)
#define OFSN_INTL_INTL_DATE_TIME_STYLE_LONG (2)
#define OFSN_INTL_INTL_DATE_TIME_STYLE_MEDIUM (3)
#define OFSN_INTL_INTL_DATE_TIME_STYLE_SHORT (4)
#define OFSN_INTL_INTL_DATE_TIME_STYLE_ISO8601 (5)


typedef int32_t ofsn_intl_intl_list_style_t;
#define OFSN_INTL_INTL_LIST_STYLE_CONJUNCTION (1)
#define OFSN_INTL_INTL_LIST_STYLE_DISJUNCTION (2)
#define OFSN_INTL_INTL_LIST_STYLE_UNIT (3)


typedef int32_t ofsn_intl_intl_normalization_form_t;
#define OFSN_INTL_INTL_NORMALIZATION_FORM_NFC (1)
#define OFSN_INTL_INTL_NORMALIZATION_FORM_NFD (2)
#define OFSN_INTL_INTL_NORMALIZATION_FORM_NFKC (3)
#define OFSN_INTL_INTL_NORMALIZATION_FORM_NFKD (4)


typedef int32_t ofsn_intl_intl_number_style_t;
#define OFSN_INTL_INTL_NUMBER_STYLE_DECIMAL (1)
#define OFSN_INTL_INTL_NUMBER_STYLE_CURRENCY (2)
#define OFSN_INTL_INTL_NUMBER_STYLE_PERCENT (3)
#define OFSN_INTL_INTL_NUMBER_STYLE_COMPACT_SHORT (4)
#define OFSN_INTL_INTL_NUMBER_STYLE_COMPACT_LONG (5)


typedef int32_t ofsn_intl_intl_plural_category_t;
#define OFSN_INTL_INTL_PLURAL_CATEGORY_ZERO (1)
#define OFSN_INTL_INTL_PLURAL_CATEGORY_ONE (2)
#define OFSN_INTL_INTL_PLURAL_CATEGORY_TWO (3)
#define OFSN_INTL_INTL_PLURAL_CATEGORY_FEW (4)
#define OFSN_INTL_INTL_PLURAL_CATEGORY_MANY (5)
#define OFSN_INTL_INTL_PLURAL_CATEGORY_OTHER (6)


typedef int32_t ofsn_intl_intl_plural_type_t;
#define OFSN_INTL_INTL_PLURAL_TYPE_CARDINAL (1)
#define OFSN_INTL_INTL_PLURAL_TYPE_ORDINAL (2)


typedef int32_t ofsn_intl_intl_relative_unit_t;
#define OFSN_INTL_INTL_RELATIVE_UNIT_SECOND (1)
#define OFSN_INTL_INTL_RELATIVE_UNIT_MINUTE (2)
#define OFSN_INTL_INTL_RELATIVE_UNIT_HOUR (3)
#define OFSN_INTL_INTL_RELATIVE_UNIT_DAY (4)
#define OFSN_INTL_INTL_RELATIVE_UNIT_WEEK (5)
#define OFSN_INTL_INTL_RELATIVE_UNIT_MONTH (6)
#define OFSN_INTL_INTL_RELATIVE_UNIT_YEAR (7)


typedef int32_t ofsn_intl_intl_segment_granularity_t;
#define OFSN_INTL_INTL_SEGMENT_GRANULARITY_GRAPHEME (1)
#define OFSN_INTL_INTL_SEGMENT_GRANULARITY_WORD (2)
#define OFSN_INTL_INTL_SEGMENT_GRANULARITY_SENTENCE (3)



#define OFSN_INTL_ERR_INTL_INVALID_LOCALE (-62001)

#define OFSN_INTL_ERR_INTL_INVALID_TIMEZONE (-62002)

#define OFSN_INTL_ERR_INTL_INVALID_OPTIONS (-62003)

#define OFSN_INTL_ERR_INTL_INVALID_UTF8 (-62004)

#define OFSN_INTL_ERR_INTL_LIMIT_EXCEEDED (-62005)



ofsn_status_t ofsn_intl_locale_normalize(const char* locale, uint64_t locale_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_intl_unicode_normalize(const char* text, uint64_t text_len, ofsn_intl_intl_normalization_form_t form, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_intl_unicode_security_inspect(const uint8_t* raw_bytes, uint64_t raw_bytes_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_intl_bidi_controls_trim(const char* text, uint64_t text_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_intl_number_format(double value, const char* locale, uint64_t locale_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_intl_datetime_format(int64_t unix_epoch_ms, const char* locale, uint64_t locale_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_intl_relative_time_format(int64_t value, ofsn_intl_intl_relative_unit_t unit, const char* locale, uint64_t locale_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_intl_list_format(const uint8_t* items, uint64_t items_len, const char* locale, uint64_t locale_len, ofsn_intl_intl_list_style_t style, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_intl_plural_rule_resolve(double value, const char* locale, uint64_t locale_len, ofsn_intl_intl_plural_type_t plural_type, ofsn_intl_intl_plural_category_t* out_value);

ofsn_status_t ofsn_intl_string_compare(const char* left, uint64_t left_len, const char* right, uint64_t right_len, const char* locale, uint64_t locale_len, const uint8_t* options, uint64_t options_len, int32_t* out_value);

ofsn_status_t ofsn_intl_text_segments_parse(const char* text, uint64_t text_len, const char* locale, uint64_t locale_len, ofsn_intl_intl_segment_granularity_t granularity, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_INTL_H */
