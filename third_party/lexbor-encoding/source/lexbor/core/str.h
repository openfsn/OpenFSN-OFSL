/*
 * Copyright (C) 2018-2023 Alexander Borisov
 *
 * Author: Alexander Borisov <borisov@lexbor.com>
 *
 * 本文件由 OFSL 从 lexbor v3.0.1 source/lexbor/core/str.h 裁剪：
 * 仅保留 core/shs.c 所需的无状态只读字符串比较接口，移除对 mraw/bst/dtoa/strtod 的依赖。
 */

#ifndef LEXBOR_STR_H
#define LEXBOR_STR_H

#ifdef __cplusplus
extern "C" {
#endif

#include "lexbor/core/base.h"

LXB_API bool
lexbor_str_data_nlocmp_right(const lxb_char_t *first, const lxb_char_t *sec,
                             size_t size);

LXB_API bool
lexbor_str_data_nupcmp_right(const lxb_char_t *first, const lxb_char_t *sec,
                             size_t size);

LXB_API bool
lexbor_str_data_ncmp(const lxb_char_t *first, const lxb_char_t *sec,
                     size_t size);

#ifdef __cplusplus
} /* extern "C" */
#endif

#endif /* LEXBOR_STR_H */
