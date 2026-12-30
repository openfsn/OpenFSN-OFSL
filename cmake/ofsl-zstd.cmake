include_guard(GLOBAL)

# Native 与 WASM 复用唯一 third_party/zstd v1.5.7（显式锁定 BSD-3-Clause）纯内存静态目标；
# 仅编译 lib/{common,compress,decompress}/*.c，定义 ZSTD_DISABLE_ASM=1 与 XXH_NAMESPACE=ZSTD_，
# 并仅向消费者暴露受控公开头文件目录（zstd.h / zstd_errors.h），严禁泄漏内部头文件与导出符号。
function(ofsl_define_private_zstd)
    if(TARGET ofsl_zstd)
        return()
    endif()

    set(_ofsl_zstd_root "${OFSL_ROOT}/third_party/zstd")
    set(_ofsl_zstd_lib "${_ofsl_zstd_root}/lib")
    foreach(_required_file IN ITEMS
        "${_ofsl_zstd_lib}/zstd.h"
        "${_ofsl_zstd_lib}/zstd_errors.h"
        "${_ofsl_zstd_root}/LICENSE"
    )
        if(NOT EXISTS "${_required_file}")
            message(FATAL_ERROR "OFSL vendored zstd source is missing: ${_required_file}")
        endif()
    endforeach()

    file(GLOB _ofsl_zstd_common_sources CONFIGURE_DEPENDS "${_ofsl_zstd_lib}/common/*.c")
    file(GLOB _ofsl_zstd_compress_sources CONFIGURE_DEPENDS "${_ofsl_zstd_lib}/compress/*.c")
    file(GLOB _ofsl_zstd_decompress_sources CONFIGURE_DEPENDS "${_ofsl_zstd_lib}/decompress/*.c")
    list(SORT _ofsl_zstd_common_sources)
    list(SORT _ofsl_zstd_compress_sources)
    list(SORT _ofsl_zstd_decompress_sources)
    set(_ofsl_zstd_sources
        ${_ofsl_zstd_common_sources}
        ${_ofsl_zstd_compress_sources}
        ${_ofsl_zstd_decompress_sources}
    )
    if(NOT _ofsl_zstd_sources)
        message(FATAL_ERROR "OFSL vendored zstd C sources are empty under ${_ofsl_zstd_lib}")
    endif()

    # 生成仅含 zstd.h 与 zstd_errors.h 的受控公开头文件目录。
    set(_ofsl_zstd_inc_dir "${CMAKE_BINARY_DIR}/third_party/ofsl-zstd/include")
    file(MAKE_DIRECTORY "${_ofsl_zstd_inc_dir}")
    configure_file(
        "${_ofsl_zstd_lib}/zstd.h"
        "${_ofsl_zstd_inc_dir}/zstd.h"
        COPYONLY
    )
    configure_file(
        "${_ofsl_zstd_lib}/zstd_errors.h"
        "${_ofsl_zstd_inc_dir}/zstd_errors.h"
        COPYONLY
    )

    add_library(ofsl_zstd STATIC ${_ofsl_zstd_sources})
    target_include_directories(ofsl_zstd
        PRIVATE
            "${_ofsl_zstd_lib}"
            "${_ofsl_zstd_lib}/common"
        PUBLIC
            "${_ofsl_zstd_inc_dir}"
    )
    target_compile_definitions(ofsl_zstd
        PRIVATE
            ZSTD_DISABLE_ASM=1
            XXH_NAMESPACE=ZSTD_
        PUBLIC
            ZSTDLIB_VISIBLE=
            ZSTDERRORLIB_VISIBLE=
            ZDICTLIB_VISIBLE=
    )
    target_compile_features(ofsl_zstd PRIVATE c_std_99)
    set_target_properties(ofsl_zstd PROPERTIES
        POSITION_INDEPENDENT_CODE ON
        C_VISIBILITY_PRESET hidden
        VISIBILITY_INLINES_HIDDEN ON
    )

    if(EMSCRIPTEN OR OFSL_TARGET_WASM)
        if(NOT COMMAND ofsl_apply_wasm_path_prefix_map_options)
            include("${OFSL_ROOT}/cmake/wasm.cmake")
        endif()
        ofsl_apply_wasm_path_prefix_map_options(ofsl_zstd)
    endif()

    if(MSVC AND NOT EMSCRIPTEN)
        target_compile_definitions(ofsl_zstd PRIVATE
            ZSTD_HEAPMODE=0
            _CRT_SECURE_NO_WARNINGS
            _CRT_SECURE_NO_DEPRECATE
            _CRT_NONSTDC_NO_DEPRECATE
        )
        target_compile_options(ofsl_zstd PRIVATE /W0 /utf-8)
        if(COMMAND ofsl_apply_msvc_reproducible)
            ofsl_apply_msvc_reproducible(ofsl_zstd)
        endif()
    elseif(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang" OR EMSCRIPTEN)
        target_compile_options(ofsl_zstd PRIVATE -w)
    endif()
endfunction()
