include_guard(GLOBAL)

include(CheckCCompilerFlag)

# Native 与 WASM 复用唯一 third_party/musl-libm 内的 musl 1.2.5 纯 C99 确定性数学静态目标；
# 仅向消费者暴露 include/ofsl_musl_libm.h，严格将 src/internal_inc 与 src/math 隔离在 PRIVATE 作用域，
# 并通过私有符号前缀与严格浮点编译选项确保零全局符号冲突与三端比特级一致。
function(ofsl_define_private_musl_libm)
    if(TARGET ofsl_musl_libm)
        return()
    endif()

    if(NOT DEFINED OFSL_ROOT OR "${OFSL_ROOT}" STREQUAL "")
        get_filename_component(OFSL_ROOT "${CMAKE_CURRENT_LIST_DIR}/.." ABSOLUTE)
    endif()

    set(_ofsl_musl_root "${OFSL_ROOT}/third_party/musl-libm")
    set(_ofsl_musl_public_inc "${_ofsl_musl_root}/include")
    set(_ofsl_musl_internal_inc "${_ofsl_musl_root}/src/internal_inc")
    set(_ofsl_musl_math_dir "${_ofsl_musl_root}/src/math")

    set(_ofsl_musl_required_headers
        "${_ofsl_musl_public_inc}/ofsl_musl_libm.h"
        "${_ofsl_musl_internal_inc}/ofsl_musl_prefix.h"
        "${_ofsl_musl_internal_inc}/ofsl_musl_features.h"
        "${_ofsl_musl_internal_inc}/ofsl_musl_endian.h"
        "${_ofsl_musl_internal_inc}/fp_arch.h"
        "${_ofsl_musl_internal_inc}/math.h"
        "${_ofsl_musl_internal_inc}/libm.h"
        "${_ofsl_musl_math_dir}/exp_data.h"
        "${_ofsl_musl_math_dir}/log_data.h"
        "${_ofsl_musl_math_dir}/log2_data.h"
        "${_ofsl_musl_math_dir}/pow_data.h"
        "${_ofsl_musl_math_dir}/sqrt_data.h"
    )
    foreach(_required_file IN LISTS _ofsl_musl_required_headers)
        if(NOT EXISTS "${_required_file}")
            message(FATAL_ERROR "OFSL vendored musl-libm header is missing: ${_required_file}")
        endif()
    endforeach()

    set(_ofsl_musl_sources
        "${_ofsl_musl_math_dir}/__cos.c"
        "${_ofsl_musl_math_dir}/__expo2.c"
        "${_ofsl_musl_math_dir}/__math_divzero.c"
        "${_ofsl_musl_math_dir}/__math_invalid.c"
        "${_ofsl_musl_math_dir}/__math_oflow.c"
        "${_ofsl_musl_math_dir}/__math_uflow.c"
        "${_ofsl_musl_math_dir}/__math_xflow.c"
        "${_ofsl_musl_math_dir}/__rem_pio2.c"
        "${_ofsl_musl_math_dir}/__rem_pio2_large.c"
        "${_ofsl_musl_math_dir}/__sin.c"
        "${_ofsl_musl_math_dir}/__tan.c"
        "${_ofsl_musl_math_dir}/acos.c"
        "${_ofsl_musl_math_dir}/acosh.c"
        "${_ofsl_musl_math_dir}/asin.c"
        "${_ofsl_musl_math_dir}/asinh.c"
        "${_ofsl_musl_math_dir}/atan.c"
        "${_ofsl_musl_math_dir}/atan2.c"
        "${_ofsl_musl_math_dir}/atanh.c"
        "${_ofsl_musl_math_dir}/cbrt.c"
        "${_ofsl_musl_math_dir}/cos.c"
        "${_ofsl_musl_math_dir}/cosh.c"
        "${_ofsl_musl_math_dir}/exp.c"
        "${_ofsl_musl_math_dir}/exp_data.c"
        "${_ofsl_musl_math_dir}/expm1.c"
        "${_ofsl_musl_math_dir}/fabs.c"
        "${_ofsl_musl_math_dir}/floor.c"
        "${_ofsl_musl_math_dir}/hypot.c"
        "${_ofsl_musl_math_dir}/log.c"
        "${_ofsl_musl_math_dir}/log10.c"
        "${_ofsl_musl_math_dir}/log1p.c"
        "${_ofsl_musl_math_dir}/log2.c"
        "${_ofsl_musl_math_dir}/log2_data.c"
        "${_ofsl_musl_math_dir}/log_data.c"
        "${_ofsl_musl_math_dir}/pow.c"
        "${_ofsl_musl_math_dir}/pow_data.c"
        "${_ofsl_musl_math_dir}/scalbn.c"
        "${_ofsl_musl_math_dir}/sin.c"
        "${_ofsl_musl_math_dir}/sinh.c"
        "${_ofsl_musl_math_dir}/sqrt.c"
        "${_ofsl_musl_math_dir}/sqrt_data.c"
        "${_ofsl_musl_math_dir}/tan.c"
        "${_ofsl_musl_math_dir}/tanh.c"
    )
    foreach(_required_src IN LISTS _ofsl_musl_sources)
        if(NOT EXISTS "${_required_src}")
            message(FATAL_ERROR "OFSL vendored musl-libm source is missing: ${_required_src}")
        endif()
    endforeach()

    add_library(ofsl_musl_libm STATIC ${_ofsl_musl_sources})

    # 私有替代头目录必须置于首位，确保所有内部 C 文件优先命中私有 math.h/features.h/libm.h，绝不泄露出未前缀符号。
    target_include_directories(ofsl_musl_libm
        PRIVATE
            "${_ofsl_musl_internal_inc}"
            "${_ofsl_musl_math_dir}"
        PUBLIC
            "${_ofsl_musl_public_inc}"
    )

    target_compile_features(ofsl_musl_libm PRIVATE c_std_99)
    set_target_properties(ofsl_musl_libm PROPERTIES
        POSITION_INDEPENDENT_CODE ON
        C_VISIBILITY_PRESET hidden
        VISIBILITY_INLINES_HIDDEN ON
    )

    # 复用 OFSL 统一严格浮点标志函数（MSVC /fp:strict，GNU/Clang/Emscripten -frounding-math -ffp-contract=off）。
    if(NOT COMMAND ofsl_apply_math_strict_fp)
        include("${OFSL_ROOT}/cmake/ofsl-module.cmake")
    endif()
    ofsl_apply_math_strict_fp(ofsl_musl_libm math)

    # 若在未启用 CXX 的纯 C 上下文中调用，补充按 C 编译器检查并应用严格浮点标志，防止遗漏。
    if(NOT MSVC AND (CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang" OR EMSCRIPTEN))
        if(NOT DEFINED CMAKE_CXX_COMPILER_ID OR NOT CMAKE_CXX_COMPILER_ID MATCHES "GNU|Clang|AppleClang")
            check_c_compiler_flag("-frounding-math" OFSL_MUSL_C_HAS_FROUNDING_MATH)
            check_c_compiler_flag("-ffp-contract=off" OFSL_MUSL_C_HAS_FFP_CONTRACT_OFF)
            if(OFSL_MUSL_C_HAS_FROUNDING_MATH)
                target_compile_options(ofsl_musl_libm PRIVATE -frounding-math)
            endif()
            if(OFSL_MUSL_C_HAS_FFP_CONTRACT_OFF)
                target_compile_options(ofsl_musl_libm PRIVATE -ffp-contract=off)
            endif()
        endif()
    endif()

    if(EMSCRIPTEN OR OFSL_TARGET_WASM)
        if(NOT COMMAND ofsl_apply_wasm_path_prefix_map_options)
            include("${OFSL_ROOT}/cmake/wasm.cmake")
        endif()
        ofsl_apply_wasm_path_prefix_map_options(ofsl_musl_libm)
    endif()

    # 仅屏蔽上游第三方 C 源码自身编译告警，绝不削弱 OFSL 自研源码告警级别。
    if(MSVC AND NOT EMSCRIPTEN)
        target_compile_options(ofsl_musl_libm PRIVATE /W0 /utf-8)
        if(COMMAND ofsl_apply_msvc_reproducible)
            ofsl_apply_msvc_reproducible(ofsl_musl_libm)
        endif()
    elseif(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang" OR EMSCRIPTEN)
        target_compile_options(ofsl_musl_libm PRIVATE -w)
    endif()
endfunction()
