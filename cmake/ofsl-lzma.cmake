include_guard(GLOBAL)

# Native 与 WASM 复用唯一 third_party/xz 5.6.3 内的 0BSD 授权 liblzma 纯内存静态目标；
# 严格禁止编译 src/xz/ CLI 与任何 LGPL/GPL 组件，仅在构建目录生成最小跨平台 config.h，
# 仅向消费者暴露 src/liblzma/api 公开头文件目录，且强制 PUBLIC 定义 LZMA_API_STATIC。
function(ofsl_define_private_lzma)
    if(TARGET ofsl_liblzma)
        return()
    endif()

    set(_ofsl_xz_root "${OFSL_ROOT}/third_party/xz")
    set(_ofsl_lzma_root "${_ofsl_xz_root}/src/liblzma")
    set(_ofsl_xz_common "${_ofsl_xz_root}/src/common")

    if(NOT EXISTS "${_ofsl_lzma_root}/api/lzma.h" OR NOT EXISTS "${_ofsl_xz_root}/COPYING.0BSD")
        message(FATAL_ERROR "OFSL vendored liblzma (0BSD) source is missing under ${_ofsl_lzma_root}")
    endif()

    set(_ofsl_lzma_sources
        "${_ofsl_xz_common}/tuklib_physmem.c"
        "${_ofsl_lzma_root}/check/check.c"
        "${_ofsl_lzma_root}/check/crc32_fast.c"
        "${_ofsl_lzma_root}/check/crc32_table.c"
        "${_ofsl_lzma_root}/check/crc64_fast.c"
        "${_ofsl_lzma_root}/check/crc64_table.c"
        "${_ofsl_lzma_root}/check/sha256.c"
        "${_ofsl_lzma_root}/common/alone_decoder.c"
        "${_ofsl_lzma_root}/common/alone_encoder.c"
        "${_ofsl_lzma_root}/common/auto_decoder.c"
        "${_ofsl_lzma_root}/common/block_buffer_decoder.c"
        "${_ofsl_lzma_root}/common/block_buffer_encoder.c"
        "${_ofsl_lzma_root}/common/block_decoder.c"
        "${_ofsl_lzma_root}/common/block_encoder.c"
        "${_ofsl_lzma_root}/common/block_header_decoder.c"
        "${_ofsl_lzma_root}/common/block_header_encoder.c"
        "${_ofsl_lzma_root}/common/block_util.c"
        "${_ofsl_lzma_root}/common/common.c"
        "${_ofsl_lzma_root}/common/easy_buffer_encoder.c"
        "${_ofsl_lzma_root}/common/easy_decoder_memusage.c"
        "${_ofsl_lzma_root}/common/easy_encoder.c"
        "${_ofsl_lzma_root}/common/easy_encoder_memusage.c"
        "${_ofsl_lzma_root}/common/easy_preset.c"
        "${_ofsl_lzma_root}/common/file_info.c"
        "${_ofsl_lzma_root}/common/filter_buffer_decoder.c"
        "${_ofsl_lzma_root}/common/filter_buffer_encoder.c"
        "${_ofsl_lzma_root}/common/filter_common.c"
        "${_ofsl_lzma_root}/common/filter_decoder.c"
        "${_ofsl_lzma_root}/common/filter_encoder.c"
        "${_ofsl_lzma_root}/common/filter_flags_decoder.c"
        "${_ofsl_lzma_root}/common/filter_flags_encoder.c"
        "${_ofsl_lzma_root}/common/hardware_physmem.c"
        "${_ofsl_lzma_root}/common/index.c"
        "${_ofsl_lzma_root}/common/index_decoder.c"
        "${_ofsl_lzma_root}/common/index_encoder.c"
        "${_ofsl_lzma_root}/common/index_hash.c"
        "${_ofsl_lzma_root}/common/lzip_decoder.c"
        "${_ofsl_lzma_root}/common/microlzma_decoder.c"
        "${_ofsl_lzma_root}/common/microlzma_encoder.c"
        "${_ofsl_lzma_root}/common/stream_buffer_decoder.c"
        "${_ofsl_lzma_root}/common/stream_buffer_encoder.c"
        "${_ofsl_lzma_root}/common/stream_decoder.c"
        "${_ofsl_lzma_root}/common/stream_encoder.c"
        "${_ofsl_lzma_root}/common/stream_flags_common.c"
        "${_ofsl_lzma_root}/common/stream_flags_decoder.c"
        "${_ofsl_lzma_root}/common/stream_flags_encoder.c"
        "${_ofsl_lzma_root}/common/string_conversion.c"
        "${_ofsl_lzma_root}/common/vli_decoder.c"
        "${_ofsl_lzma_root}/common/vli_encoder.c"
        "${_ofsl_lzma_root}/common/vli_size.c"
        "${_ofsl_lzma_root}/delta/delta_common.c"
        "${_ofsl_lzma_root}/delta/delta_decoder.c"
        "${_ofsl_lzma_root}/delta/delta_encoder.c"
        "${_ofsl_lzma_root}/lz/lz_decoder.c"
        "${_ofsl_lzma_root}/lz/lz_encoder.c"
        "${_ofsl_lzma_root}/lz/lz_encoder_mf.c"
        "${_ofsl_lzma_root}/lzma/fastpos_table.c"
        "${_ofsl_lzma_root}/lzma/lzma_decoder.c"
        "${_ofsl_lzma_root}/lzma/lzma_encoder.c"
        "${_ofsl_lzma_root}/lzma/lzma_encoder_optimum_fast.c"
        "${_ofsl_lzma_root}/lzma/lzma_encoder_optimum_normal.c"
        "${_ofsl_lzma_root}/lzma/lzma_encoder_presets.c"
        "${_ofsl_lzma_root}/lzma/lzma2_decoder.c"
        "${_ofsl_lzma_root}/lzma/lzma2_encoder.c"
        "${_ofsl_lzma_root}/rangecoder/price_table.c"
        "${_ofsl_lzma_root}/simple/arm.c"
        "${_ofsl_lzma_root}/simple/arm64.c"
        "${_ofsl_lzma_root}/simple/armthumb.c"
        "${_ofsl_lzma_root}/simple/ia64.c"
        "${_ofsl_lzma_root}/simple/powerpc.c"
        "${_ofsl_lzma_root}/simple/riscv.c"
        "${_ofsl_lzma_root}/simple/simple_coder.c"
        "${_ofsl_lzma_root}/simple/simple_decoder.c"
        "${_ofsl_lzma_root}/simple/simple_encoder.c"
        "${_ofsl_lzma_root}/simple/sparc.c"
        "${_ofsl_lzma_root}/simple/x86.c"
    )
    foreach(_src IN LISTS _ofsl_lzma_sources)
        if(NOT EXISTS "${_src}")
            message(FATAL_ERROR "OFSL vendored liblzma source is missing: ${_src}")
        endif()
    endforeach()

    set(_ofsl_lzma_gen_dir "${CMAKE_BINARY_DIR}/third_party/ofsl-lzma")
    file(MAKE_DIRECTORY "${_ofsl_lzma_gen_dir}")
    file(WRITE "${_ofsl_lzma_gen_dir}/config.h"
"/* OFSL generated minimal cross-platform config.h for 0BSD liblzma */
#ifndef OFSL_LZMA_CONFIG_H
#define OFSL_LZMA_CONFIG_H

#define HAVE_INTTYPES_H 1
#define HAVE_STDINT_H 1
#define HAVE_STDBOOL_H 1
#define HAVE_LIMITS_H 1
#define HAVE_VISIBILITY 0
#define ASSUME_RAM 128

#define HAVE_CHECK_CRC32 1
#define HAVE_CHECK_CRC64 1
#define HAVE_CHECK_SHA256 1

#define HAVE_ENCODERS 1
#define HAVE_ENCODER_LZMA1 1
#define HAVE_ENCODER_LZMA2 1
#define HAVE_ENCODER_DELTA 1
#define HAVE_ENCODER_X86 1
#define HAVE_ENCODER_ARM 1
#define HAVE_ENCODER_ARMTHUMB 1
#define HAVE_ENCODER_ARM64 1
#define HAVE_ENCODER_POWERPC 1
#define HAVE_ENCODER_IA64 1
#define HAVE_ENCODER_SPARC 1
#define HAVE_ENCODER_RISCV 1

#define HAVE_DECODERS 1
#define HAVE_DECODER_LZMA1 1
#define HAVE_DECODER_LZMA2 1
#define HAVE_DECODER_DELTA 1
#define HAVE_DECODER_X86 1
#define HAVE_DECODER_ARM 1
#define HAVE_DECODER_ARMTHUMB 1
#define HAVE_DECODER_ARM64 1
#define HAVE_DECODER_POWERPC 1
#define HAVE_DECODER_IA64 1
#define HAVE_DECODER_SPARC 1
#define HAVE_DECODER_RISCV 1

#define HAVE_MF_HC3 1
#define HAVE_MF_HC4 1
#define HAVE_MF_BT2 1
#define HAVE_MF_BT3 1
#define HAVE_MF_BT4 1
#define HAVE_LZIP_DECODER 1

#if defined(__GNUC__) || defined(__clang__)
#  define HAVE___BUILTIN_BSWAPXX 1
#  define HAVE___BUILTIN_ASSUME_ALIGNED 1
#endif

#if defined(__x86_64__) || defined(_M_X64) || defined(__i386__) || defined(_M_IX86) || defined(__aarch64__) || defined(_M_ARM64)
#  define TUKLIB_FAST_UNALIGNED_ACCESS 1
#endif

#if defined(__unix__) && !defined(_WIN32) && !defined(__EMSCRIPTEN__)
#  define TUKLIB_PHYSMEM_SYSCONF 1
#endif

#endif
")

    add_library(ofsl_liblzma STATIC ${_ofsl_lzma_sources})
    target_include_directories(ofsl_liblzma
        PRIVATE
            "${_ofsl_lzma_gen_dir}"
            "${_ofsl_xz_common}"
            "${_ofsl_lzma_root}/common"
            "${_ofsl_lzma_root}/check"
            "${_ofsl_lzma_root}/lz"
            "${_ofsl_lzma_root}/rangecoder"
            "${_ofsl_lzma_root}/lzma"
            "${_ofsl_lzma_root}/delta"
            "${_ofsl_lzma_root}/simple"
        PUBLIC
            "${_ofsl_lzma_root}/api"
    )
    target_compile_definitions(ofsl_liblzma
        PRIVATE
            HAVE_CONFIG_H=1
            TUKLIB_SYMBOL_PREFIX=lzma_
        PUBLIC
            LZMA_API_STATIC=1
    )
    target_compile_features(ofsl_liblzma PRIVATE c_std_11)
    set_target_properties(ofsl_liblzma PROPERTIES
        POSITION_INDEPENDENT_CODE ON
        C_VISIBILITY_PRESET hidden
        VISIBILITY_INLINES_HIDDEN ON
    )

    if(EMSCRIPTEN OR OFSL_TARGET_WASM)
        if(NOT COMMAND ofsl_apply_wasm_path_prefix_map_options)
            include("${OFSL_ROOT}/cmake/wasm.cmake")
        endif()
        ofsl_apply_wasm_path_prefix_map_options(ofsl_liblzma)
    endif()

    if(MSVC AND NOT EMSCRIPTEN)
        target_compile_definitions(ofsl_liblzma PRIVATE
            _CRT_SECURE_NO_DEPRECATE
            _CRT_NONSTDC_NO_DEPRECATE
        )
        target_compile_options(ofsl_liblzma PRIVATE /W0 /utf-8)
        if(COMMAND ofsl_apply_msvc_reproducible)
            ofsl_apply_msvc_reproducible(ofsl_liblzma)
        endif()
    elseif(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang" OR EMSCRIPTEN)
        target_compile_options(ofsl_liblzma PRIVATE -w)
    endif()
endfunction()
