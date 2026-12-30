#ifndef OFSL_MUSL_PREFIX_H
#define OFSL_MUSL_PREFIX_H

/* 内部私有符号重命名头文件：严禁暴露给消费者，仅用于编译 ofsl_musl_libm。
 * 目的：确保静态库中所有非 static 函数与只读查找表均带有 ofsl_musl_ 前缀，零全局符号冲突。 */

#include <float.h>

#if defined(FLT_EVAL_METHOD) && FLT_EVAL_METHOD != 0 && FLT_EVAL_METHOD != 1
#error "ofsl_musl_libm 要求 FLT_EVAL_METHOD 为 0 或 1，以确保跨端 IEEE-754 双精度比特级一致"
#endif

/* 强制关闭平台相关 FMA 快捷分支与硬件整型转换指令路径，确保三端走同一确定性 IEEE-754 软件路径。 */
#ifdef __FP_FAST_FMA
#undef __FP_FAST_FMA
#endif
#define __FP_FAST_FMA 0

#ifdef TOINT_INTRINSICS
#undef TOINT_INTRINSICS
#endif
#define TOINT_INTRINSICS 0

/* 公开 22 个双精度初等函数符号重命名 */
#define sin   ofsl_musl_sin
#define cos   ofsl_musl_cos
#define tan   ofsl_musl_tan
#define asin  ofsl_musl_asin
#define acos  ofsl_musl_acos
#define atan  ofsl_musl_atan
#define atan2 ofsl_musl_atan2

#define exp   ofsl_musl_exp
#define expm1 ofsl_musl_expm1
#define log   ofsl_musl_log
#define log1p ofsl_musl_log1p
#define log2  ofsl_musl_log2
#define log10 ofsl_musl_log10

#define pow   ofsl_musl_pow
#define cbrt  ofsl_musl_cbrt
#define hypot ofsl_musl_hypot

#define sinh  ofsl_musl_sinh
#define cosh  ofsl_musl_cosh
#define tanh  ofsl_musl_tanh
#define asinh ofsl_musl_asinh
#define acosh ofsl_musl_acosh
#define atanh ofsl_musl_atanh

/* 内部基础辅助函数符号重命名 */
#define fabs     ofsl_musl_fabs
#define floor    ofsl_musl_floor
#define sqrt     ofsl_musl_sqrt
#define scalbn   ofsl_musl_scalbn
#define copysign ofsl_musl_copysign

/* musl 内部内核函数与只读查找表符号重命名 */
#define __sin            ofsl_musl___sin
#define __cos            ofsl_musl___cos
#define __tan            ofsl_musl___tan
#define __rem_pio2       ofsl_musl___rem_pio2
#define __rem_pio2_large ofsl_musl___rem_pio2_large
#define __expo2          ofsl_musl___expo2

#define __math_divzero ofsl_musl___math_divzero
#define __math_invalid ofsl_musl___math_invalid
#define __math_oflow   ofsl_musl___math_oflow
#define __math_uflow   ofsl_musl___math_uflow
#define __math_xflow   ofsl_musl___math_xflow

#define __exp_data     ofsl_musl___exp_data
#define __log_data     ofsl_musl___log_data
#define __log2_data    ofsl_musl___log2_data
#define __pow_log_data ofsl_musl___pow_log_data
#define __rsqrt_tab    ofsl_musl___rsqrt_tab
#define __signgam      ofsl_musl___signgam

#endif /* OFSL_MUSL_PREFIX_H */
