#ifndef OFSL_MUSL_LIBM_H
#define OFSL_MUSL_LIBM_H

/* OFSL 私有裁剪版 musl 1.2.5 纯 C99 确定性双精度数学库公开头文件。
 * 所有导出符号均使用 ofsl_musl_ 前缀隔离，避免与宿主系统 libm/UCRT 发生冲突。 */

#ifdef __cplusplus
extern "C" {
#endif

/* 三角函数 */
double ofsl_musl_sin(double x);
double ofsl_musl_cos(double x);
double ofsl_musl_tan(double x);
double ofsl_musl_asin(double x);
double ofsl_musl_acos(double x);
double ofsl_musl_atan(double x);
double ofsl_musl_atan2(double y, double x);

/* 指数与对数函数 */
double ofsl_musl_exp(double x);
double ofsl_musl_expm1(double x);
double ofsl_musl_log(double x);
double ofsl_musl_log1p(double x);
double ofsl_musl_log2(double x);
double ofsl_musl_log10(double x);

/* 幂与根式函数 */
double ofsl_musl_pow(double x, double y);
double ofsl_musl_cbrt(double x);
double ofsl_musl_hypot(double x, double y);

/* 双曲与反双曲函数 */
double ofsl_musl_sinh(double x);
double ofsl_musl_cosh(double x);
double ofsl_musl_tanh(double x);
double ofsl_musl_asinh(double x);
double ofsl_musl_acosh(double x);
double ofsl_musl_atanh(double x);

#ifdef __cplusplus
}
#endif

#endif /* OFSL_MUSL_LIBM_H */
