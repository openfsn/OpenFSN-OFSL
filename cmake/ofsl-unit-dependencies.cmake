# @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1b-runtime-decouple-and-x509
# OFSL 各单元第三方库按需探测函数（从 ofsl-native-plan.cmake 拆分，确保单文件 ≤ 30 KB）。
include_guard(GLOBAL)
cmake_policy(SET CMP0057 NEW)

# text_codec / regexp / intl / ofstd（以及按需启用时的 uri）私有链接 ofsl_libunicode。
function(ofsl_units_require_libunicode out_var)
    set(_units ${ARGN})
    set(_needs FALSE)
    foreach(_unit IN LISTS _units)
        if("${_unit}" STREQUAL "text_codec"
            OR "${_unit}" STREQUAL "regexp"
            OR "${_unit}" STREQUAL "intl"
            OR "${_unit}" STREQUAL "ofstd")
            set(_needs TRUE)
            break()
        endif()
    endforeach()
    if(NOT _needs AND "uri" IN_LIST _units)
        if(OFSL_URI_USE_LIBUNICODE)
            set(_needs TRUE)
        elseif(EXISTS "${OFSL_ROOT}/third_party/libregexp/libunicode.c")
            set(_uri_glob_patterns
                "${OFSL_ROOT}/cpp/core/uri/*.cpp"
                "${OFSL_ROOT}/cpp/core/uri/*.h"
                "${OFSL_ROOT}/cpp/core/uri/*.hpp")
            if(OFSL_NATIVE_FACTS_MODE OR CMAKE_SCRIPT_MODE_FILE)
                file(GLOB _uri_sources ${_uri_glob_patterns})
            else()
                file(GLOB _uri_sources CONFIGURE_DEPENDS ${_uri_glob_patterns})
            endif()
            foreach(_uri_source IN LISTS _uri_sources)
                file(STRINGS "${_uri_source}" _uri_libunicode_refs REGEX "libunicode\\.h")
                if(_uri_libunicode_refs)
                    set(_needs TRUE)
                    break()
                endif()
            endforeach()
        endif()
    endif()
    set(${out_var} ${_needs} PARENT_SCOPE)
endfunction()

# binary、compression、archive、time、intl 与 ofstd 私有链接纯内存 ofsl_zlib（time/intl 经 ofsl_cctz 解压嵌入式 tzdata）。
function(ofsl_units_require_zlib out_var)
    set(_units ${ARGN})
    set(_needs FALSE)
    if("binary" IN_LIST _units OR "compression" IN_LIST _units OR "archive" IN_LIST _units OR "time" IN_LIST _units OR "intl" IN_LIST _units OR "ofstd" IN_LIST _units)
        set(_needs TRUE)
    endif()
    set(${out_var} ${_needs} PARENT_SCOPE)
endfunction()

# compression_xz_bzip2 与 archive 私有链接纯内存 ofsl_bzip2（bzip2 1.0.8，BZ_NO_STDIO）。
function(ofsl_units_require_bzip2 out_var)
    set(_units ${ARGN})
    set(_needs FALSE)
    if("compression_xz_bzip2" IN_LIST _units OR "archive" IN_LIST _units)
        set(_needs TRUE)
    endif()
    set(${out_var} ${_needs} PARENT_SCOPE)
endfunction()

# compression_xz_bzip2 与 archive 私有链接纯内存 ofsl_liblzma（xz 5.6.3 0BSD 子集）。
function(ofsl_units_require_lzma out_var)
    set(_units ${ARGN})
    set(_needs FALSE)
    if("compression_xz_bzip2" IN_LIST _units OR "archive" IN_LIST _units)
        set(_needs TRUE)
    endif()
    set(${out_var} ${_needs} PARENT_SCOPE)
endfunction()

# compression_xz_bzip2 私有链接纯内存 ofsl_brotli（brotli v1.2.1 MIT）。
function(ofsl_units_require_brotli out_var)
    set(_units ${ARGN})
    set(_needs FALSE)
    if("compression_xz_bzip2" IN_LIST _units)
        set(_needs TRUE)
    endif()
    set(${out_var} ${_needs} PARENT_SCOPE)
endfunction()

# compression_xz_bzip2 与 archive 私有链接纯内存 ofsl_zstd（zstd v1.5.7 锁定 BSD-3-Clause）。
function(ofsl_units_require_zstd out_var)
    set(_units ${ARGN})
    set(_needs FALSE)
    if("compression_xz_bzip2" IN_LIST _units OR "archive" IN_LIST _units)
        set(_needs TRUE)
    endif()
    set(${out_var} ${_needs} PARENT_SCOPE)
endfunction()

# regexp 私有链接纯内存正则引擎 ofsl_libregexp（依赖 ofsl_libunicode）。
function(ofsl_units_require_libregexp out_var)
    set(_units ${ARGN})
    set(_needs FALSE)
    if("regexp" IN_LIST _units)
        set(_needs TRUE)
    endif()
    set(${out_var} ${_needs} PARENT_SCOPE)
endfunction()

# text_codec / ofstd 私有链接 ofsl_lexbor_encoding。
function(ofsl_units_require_lexbor_encoding out_var)
    set(_units ${ARGN})
    set(_needs FALSE)
    foreach(_unit IN LISTS _units)
        if("${_unit}" STREQUAL "text_codec"
            OR "${_unit}" STREQUAL "ofstd")
            set(_needs TRUE)
            break()
        endif()
    endforeach()
    set(${out_var} ${_needs} PARENT_SCOPE)
endfunction()

# math / ofstd 私有链接三端同源确定性数学库 ofsl_musl_libm。
function(ofsl_units_require_musl_libm out_var)
    set(_units ${ARGN})
    set(_needs FALSE)
    if("math" IN_LIST _units OR "ofstd" IN_LIST _units)
        set(_needs TRUE)
    endif()
    set(${out_var} ${_needs} PARENT_SCOPE)
endfunction()

# time / intl / ofstd 私有链接纯内存时区库 ofsl_cctz（内嵌压缩 IANA tzdata）。
function(ofsl_units_require_cctz out_var)
    set(_units ${ARGN})
    set(_needs FALSE)
    if("time" IN_LIST _units OR "intl" IN_LIST _units OR "ofstd" IN_LIST _units)
        set(_needs TRUE)
    endif()
    set(${out_var} ${_needs} PARENT_SCOPE)
endfunction()

# text_utils / ofstd 私有链接 header-only ofsl_fmt_header_only（复用 soci/3rdparty/fmt）。
function(ofsl_units_require_fmt out_var)
    set(_units ${ARGN})
    set(_needs FALSE)
    if("text_utils" IN_LIST _units OR "ofstd" IN_LIST _units)
        set(_needs TRUE)
    endif()
    set(${out_var} ${_needs} PARENT_SCOPE)
endfunction()

# format_html / app_shell 私有链接 Layer 0 纯 C++ HTML 白名单净化器 ofsl_html_sanitizer（守 P9）。
function(ofsl_units_require_html_sanitizer out_var)
    set(_units ${ARGN})
    set(_needs FALSE)
    if("format_html" IN_LIST _units OR "app_shell" IN_LIST _units)
        set(_needs TRUE)
    endif()
    set(${out_var} ${_needs} PARENT_SCOPE)
endfunction()
