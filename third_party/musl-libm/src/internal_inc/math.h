#ifndef OFSL_MUSL_INTERNAL_MATH_H
#define OFSL_MUSL_INTERNAL_MATH_H

/* 内部替代 <math.h>：严禁引入宿主系统 <math.h>，防止未前缀化标准符号或内联声明污染。 */
#include <stdint.h>
#include "ofsl_musl_prefix.h"

typedef double double_t;
typedef float float_t;

#ifndef INFINITY
#if defined(__GNUC__) || defined(__clang__)
#define INFINITY (__builtin_inff())
#else
#define INFINITY ((float)(1e+300 * 1e+300))
#endif
#endif

#ifndef NAN
#if defined(__GNUC__) || defined(__clang__)
#define NAN (__builtin_nanf(""))
#else
#define NAN (INFINITY - INFINITY)
#endif
#endif

static inline int ofsl_musl_isnan_d(double x)
{
	union {
		double f;
		uint64_t i;
	} u;
	u.f = x;
	return (u.i & 0x7fffffffffffffffULL) > 0x7ff0000000000000ULL;
}

#ifndef isnan
#define isnan(x) ofsl_musl_isnan_d((double)(x))
#endif

double sin(double);
double cos(double);
double tan(double);
double asin(double);
double acos(double);
double atan(double);
double atan2(double, double);
double exp(double);
double expm1(double);
double log(double);
double log1p(double);
double log2(double);
double log10(double);
double pow(double, double);
double cbrt(double);
double hypot(double, double);
double sinh(double);
double cosh(double);
double tanh(double);
double asinh(double);
double acosh(double);
double atanh(double);

double fabs(double);
double floor(double);
double sqrt(double);
double scalbn(double, int);

#endif /* OFSL_MUSL_INTERNAL_MATH_H */
