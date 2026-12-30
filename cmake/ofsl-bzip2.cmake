include_guard(GLOBAL)

# Native 与 WASM 复用唯一 third_party/bzip2 1.0.8 纯内存静态目标；
# 仅编译核心压缩/解压源并定义 BZ_NO_STDIO，绝不引入 CLI 工具与 stdio 依赖，
# 且仅向消费者暴露受控公开头文件目录（仅含 bzlib.h），将 bzlib_private.h 严格隔离在 PRIVATE 作用域。
function(ofsl_define_private_bzip2)
    if(TARGET ofsl_bzip2)
        return()
    endif()

    set(_ofsl_bzip2_root "${OFSL_ROOT}/third_party/bzip2")
    set(_ofsl_bzip2_sources
        "${_ofsl_bzip2_root}/blocksort.c"
        "${_ofsl_bzip2_root}/huffman.c"
        "${_ofsl_bzip2_root}/crctable.c"
        "${_ofsl_bzip2_root}/randtable.c"
        "${_ofsl_bzip2_root}/compress.c"
        "${_ofsl_bzip2_root}/decompress.c"
        "${_ofsl_bzip2_root}/bzlib.c"
        "${OFSL_ROOT}/cpp/runtime/ofsl_bzip2_error_bridge.c"
    )
    foreach(_required_file IN ITEMS
        "${_ofsl_bzip2_root}/bzlib.h"
        "${_ofsl_bzip2_root}/bzlib_private.h"
        "${_ofsl_bzip2_root}/LICENSE"
        ${_ofsl_bzip2_sources}
    )
        if(NOT EXISTS "${_required_file}")
            message(FATAL_ERROR "OFSL vendored bzip2 source is missing: ${_required_file}")
        endif()
    endforeach()

    # 生成仅含 bzlib.h 的受控公开头文件目录，禁止将 bzlib_private.h 暴露到 PUBLIC/INTERFACE。
    set(_ofsl_bzip2_inc_dir "${CMAKE_BINARY_DIR}/third_party/ofsl-bzip2/include")
    file(MAKE_DIRECTORY "${_ofsl_bzip2_inc_dir}")
    configure_file(
        "${_ofsl_bzip2_root}/bzlib.h"
        "${_ofsl_bzip2_inc_dir}/bzlib.h"
        COPYONLY
    )

    add_library(ofsl_bzip2 STATIC ${_ofsl_bzip2_sources})
    target_include_directories(ofsl_bzip2
        PRIVATE
            "${_ofsl_bzip2_root}"
        PUBLIC
            "${_ofsl_bzip2_inc_dir}"
    )
    # PUBLIC 传播 BZ_NO_STDIO，确保消费者包含 bzlib.h 时同样不引入 stdio.h。
    target_compile_definitions(ofsl_bzip2
        PUBLIC
            BZ_NO_STDIO=1
    )
    target_compile_features(ofsl_bzip2 PRIVATE c_std_99)
    set_target_properties(ofsl_bzip2 PROPERTIES
        POSITION_INDEPENDENT_CODE ON
        C_VISIBILITY_PRESET hidden
        VISIBILITY_INLINES_HIDDEN ON
    )

    if(EMSCRIPTEN OR OFSL_TARGET_WASM)
        if(NOT COMMAND ofsl_apply_wasm_path_prefix_map_options)
            include("${OFSL_ROOT}/cmake/wasm.cmake")
        endif()
        ofsl_apply_wasm_path_prefix_map_options(ofsl_bzip2)
    endif()

    if(MSVC AND NOT EMSCRIPTEN)
        target_compile_definitions(ofsl_bzip2 PRIVATE
            _CRT_SECURE_NO_DEPRECATE
            _CRT_NONSTDC_NO_DEPRECATE
        )
        target_compile_options(ofsl_bzip2 PRIVATE /W0 /utf-8)
        if(COMMAND ofsl_apply_msvc_reproducible)
            ofsl_apply_msvc_reproducible(ofsl_bzip2)
        endif()
    elseif(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang" OR EMSCRIPTEN)
        target_compile_options(ofsl_bzip2 PRIVATE -w)
    endif()
endfunction()
