/* 由 OFSL Generator 自动生成的 deterministic_random 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for deterministic_random. */
#ifndef OFSN_DETERMINISTIC_RANDOM_H
#define OFSN_DETERMINISTIC_RANDOM_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_random_sequence ofsn_random_sequence_t;


typedef int32_t ofsn_deterministic_random_deterministic_random_algorithm_t;
#define OFSN_DETERMINISTIC_RANDOM_DETERMINISTIC_RANDOM_ALGORITHM_MT19937_64_V1 (1)


typedef int32_t ofsn_deterministic_random_engine_security_t;
#define OFSN_DETERMINISTIC_RANDOM_ENGINE_SECURITY_NOT_CRYPTOGRAPHIC (1)





ofsn_status_t ofsn_random_sequence_create(uint64_t seed, ofsn_deterministic_random_deterministic_random_algorithm_t algorithm, ofsn_random_sequence_t** out_handle);

ofsn_status_t ofsn_random_sequence_destroy(ofsn_random_sequence_t* sequence);

ofsn_status_t ofsn_random_sequence_fill(ofsn_random_sequence_t* sequence, uint64_t length, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_random_sequence_next(ofsn_random_sequence_t* sequence, uint64_t* out_value);

ofsn_status_t ofsn_random_sequence_algorithm_get(ofsn_random_sequence_t* sequence, ofsn_deterministic_random_deterministic_random_algorithm_t* out_value);

ofsn_status_t ofsn_random_uint64_derive(uint64_t seed, uint64_t* out_value);

ofsn_status_t ofsn_random_sequence_uniform_int_derive(ofsn_random_sequence_t* sequence, int64_t min_inclusive, int64_t max_inclusive, int64_t* out_value);

ofsn_status_t ofsn_random_sequence_uniform_float_derive(ofsn_random_sequence_t* sequence, double min_inclusive, double max_exclusive, double* out_value);

ofsn_status_t ofsn_random_sequence_uuid_derive(ofsn_random_sequence_t* sequence, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_deterministic_random_owner_cleanup(void);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_DETERMINISTIC_RANDOM_H */
