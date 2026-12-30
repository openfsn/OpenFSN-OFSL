#ifndef OFSL_MUSL_FEATURES_H
#define OFSL_MUSL_FEATURES_H

/* 内部特性与符号前缀头：替代上游 <features.h>，避免遮蔽宿主 glibc 系统 <features.h>。 */
#include "ofsl_musl_prefix.h"

#if defined(__GNUC__) || defined(__clang__)
#define weak __attribute__((__weak__))
#define hidden __attribute__((__visibility__("hidden")))
#else
#define weak
#define hidden
#endif

#endif /* OFSL_MUSL_FEATURES_H */
