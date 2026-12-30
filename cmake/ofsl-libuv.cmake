include_guard(GLOBAL)

# Native 复用唯一 third_party/libuv 1.49.2 静态目标（uv_a），零修改源码树，与 Network libuv 共享同一上游目标不冲突。
function(ofsl_define_private_libuv)
    if(EMSCRIPTEN OR OFSL_TARGET_WASM)
        message(FATAL_ERROR "OFSL vendored libuv is Native-only and must not be registered for WASM")
    endif()
    if(TARGET ofsl_libuv)
        return()
    endif()
    set(_ofsl_libuv_root "${OFSL_ROOT}/third_party/libuv")
    if(NOT EXISTS "${_ofsl_libuv_root}/CMakeLists.txt" OR NOT EXISTS "${_ofsl_libuv_root}/include/uv.h")
        message(FATAL_ERROR "OFSL vendored libuv source is missing under ${_ofsl_libuv_root}")
    endif()

    if(NOT TARGET uv_a)
        set(LIBUV_BUILD_SHARED OFF CACHE BOOL "Build the pinned libuv statically" FORCE)
        set(LIBUV_BUILD_TESTS OFF CACHE BOOL "Do not build libuv tests inside OFSL" FORCE)
        set(LIBUV_BUILD_BENCH OFF CACHE BOOL "Do not build libuv benchmarks inside OFSL" FORCE)
        add_subdirectory("${_ofsl_libuv_root}" "${CMAKE_BINARY_DIR}/third_party/ofsl-libuv" EXCLUDE_FROM_ALL)
        if(NOT TARGET uv_a)
            message(FATAL_ERROR "OFSL vendored libuv target uv_a is missing after source build")
        endif()
        set_target_properties(uv_a PROPERTIES
            OUTPUT_NAME "ofsl_libuv"
            POSITION_INDEPENDENT_CODE ON
            C_VISIBILITY_PRESET hidden
            VISIBILITY_INLINES_HIDDEN ON
        )
        if(WIN32)
            set_target_properties(uv_a PROPERTIES PREFIX "")
        endif()
        if(MSVC)
            ofsl_apply_msvc_reproducible(uv_a)
        endif()
    endif()

    add_library(ofsl_libuv INTERFACE)
    target_include_directories(ofsl_libuv INTERFACE "${_ofsl_libuv_root}/include")
    target_link_libraries(ofsl_libuv INTERFACE uv_a)
    if(WIN32)
        target_link_libraries(ofsl_libuv INTERFACE dbghelp)
    endif()
endfunction()
