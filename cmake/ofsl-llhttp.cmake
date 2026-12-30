# @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-oss-cmake
# OFSL 私有 llhttp release/v9.5.0 纯 CMake 静态适配层（零修改 third_party/llhttp 上游源码）。
include_guard(GLOBAL)

function(ofsl_define_private_llhttp)
    if(EMSCRIPTEN OR OFSL_TARGET_WASM)
        message(FATAL_ERROR "OFSL vendored llhttp is Native-only and must not be registered for WASM")
    endif()
    if(TARGET ofsl_llhttp)
        return()
    endif()

    set(_ofsl_llhttp_root "${OFSL_ROOT}/third_party/llhttp")
    set(_ofsl_llhttp_sources
        "${_ofsl_llhttp_root}/src/llhttp.c"
        "${_ofsl_llhttp_root}/src/api.c"
        "${_ofsl_llhttp_root}/src/http.c"
    )
    if(NOT EXISTS "${_ofsl_llhttp_root}/include/llhttp.h")
        message(FATAL_ERROR "OFSL vendored llhttp header is missing under ${_ofsl_llhttp_root}/include/llhttp.h")
    endif()
    foreach(_src IN LISTS _ofsl_llhttp_sources)
        if(NOT EXISTS "${_src}")
            message(FATAL_ERROR "OFSL vendored llhttp source is missing: ${_src}")
        endif()
    endforeach()

    add_library(ofsl_llhttp STATIC ${_ofsl_llhttp_sources})
    target_include_directories(ofsl_llhttp PUBLIC "${_ofsl_llhttp_root}/include")
    target_compile_features(ofsl_llhttp PRIVATE c_std_99)
    set_target_properties(ofsl_llhttp PROPERTIES
        OUTPUT_NAME "ofsl_llhttp"
        POSITION_INDEPENDENT_CODE ON
        C_VISIBILITY_PRESET hidden
        CXX_VISIBILITY_PRESET hidden
        VISIBILITY_INLINES_HIDDEN ON
        MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>"
    )
    if(WIN32)
        set_target_properties(ofsl_llhttp PROPERTIES PREFIX "")
    endif()
    if(MSVC AND NOT EMSCRIPTEN)
        target_compile_options(ofsl_llhttp PRIVATE /utf-8)
        if(COMMAND ofsl_apply_msvc_reproducible)
            ofsl_apply_msvc_reproducible(ofsl_llhttp)
        endif()
    endif()
endfunction()
