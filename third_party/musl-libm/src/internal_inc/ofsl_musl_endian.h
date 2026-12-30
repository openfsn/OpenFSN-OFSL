#ifndef OFSL_MUSL_ENDIAN_H
#define OFSL_MUSL_ENDIAN_H

/* 内部字节序宏定义：替代上游 <endian.h>，避免遮蔽宿主系统头文件。 */
#ifndef __LITTLE_ENDIAN
#define __LITTLE_ENDIAN 1234
#endif
#ifndef __BIG_ENDIAN
#define __BIG_ENDIAN 4321
#endif

#ifndef __BYTE_ORDER
#if defined(__BYTE_ORDER__) && defined(__ORDER_BIG_ENDIAN__) && (__BYTE_ORDER__ == __ORDER_BIG_ENDIAN__)
#define __BYTE_ORDER __BIG_ENDIAN
#else
#define __BYTE_ORDER __LITTLE_ENDIAN
#endif
#endif

#endif /* OFSL_MUSL_ENDIAN_H */
