# OFSL Botan 构建入口；Botan 上游仍由 configure.py 生成自身构建文件。
# 生成的静态库只作为 OFSL 内部依赖，不将 Botan ABI 暴露到 SDK 公共面。

set(OFSL_BOTAN_SOURCE_DIR "${CMAKE_CURRENT_SOURCE_DIR}")
if(NOT DEFINED OFSL_ROOT OR NOT EXISTS "${OFSL_ROOT}/cmake/botan_configure.py")
    message(FATAL_ERROR "Botan 必须经 OFSL 根 CMakeLists.txt 配置")
endif()
if(NOT DEFINED OFSL_BOTAN_OUTPUT_BASE_DIR OR "${OFSL_BOTAN_OUTPUT_BASE_DIR}" STREQUAL "")
    message(FATAL_ERROR "OFSL_BOTAN_OUTPUT_BASE_DIR 未设置；无法保持 Botan 原构建输出布局")
endif()
set(OFSL_BOTAN_BUILD_DIR "${OFSL_BOTAN_OUTPUT_BASE_DIR}/third_party/botan")
if(OFSL_BOTAN_SHA256_ONLY)
    # 配置身份进独立目录，禁止把全算法旧归档误当最小SHA闭包。
    set(OFSL_BOTAN_BUILD_DIR "${OFSL_BOTAN_OUTPUT_BASE_DIR}/third_party/botan-sha256")
endif()
set(OFSL_BOTAN_BUILD_DIR "${OFSL_BOTAN_BUILD_DIR}" CACHE PATH "Botan output directory for this versioned CMake configuration" FORCE)
set(OFSL_BOTAN_AMALGAMATION_NAME "ofsl_botan_all")
if(MSVC)
    set(_ofsl_botan_upstream_static_library "${OFSL_BOTAN_BUILD_DIR}/botan-3.lib")
else()
    set(_ofsl_botan_upstream_static_library "${OFSL_BOTAN_BUILD_DIR}/libbotan-3.a")
endif()
set(OFSL_BOTAN_STATIC_LIBRARY "${OFSL_BOTAN_BUILD_DIR}/botan.lib")
set(OFSL_BOTAN_PUBLIC_INCLUDE_DIR "${OFSL_BOTAN_BUILD_DIR}/build/include/public")
set(_ofsl_botan_legacy_static_library "${OFSL_BOTAN_BUILD_DIR}/libbotan.a")

# CMake 不会因 OUTPUT_NAME 变化清除旧归档；Botan 每次构建前只删除已淘汰的旧名称。
add_custom_target(ofsl_botan_remove_legacy_archive
    COMMAND "${CMAKE_COMMAND}" -E rm -f "${_ofsl_botan_legacy_static_library}"
    VERBATIM
)

file(GLOB_RECURSE _ofsl_botan_source_inputs
    CONFIGURE_DEPENDS
    LIST_DIRECTORIES FALSE
    "${OFSL_BOTAN_SOURCE_DIR}/src/*"
)
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS
    "${OFSL_BOTAN_SOURCE_DIR}/configure.py"
    "${OFSL_BOTAN_SOURCE_DIR}/.ofsl-vendor-marker.json"
    "${OFSL_ROOT}/cmake/botan_configure.py"
    ${_ofsl_botan_source_inputs}
)

if(NOT EXISTS "${OFSL_BOTAN_SOURCE_DIR}/configure.py")
    message(FATAL_ERROR "vendored Botan configure.py not found: ${OFSL_BOTAN_SOURCE_DIR}/configure.py")
endif()

if(DEFINED ENV{OFSL_PYTHON} AND EXISTS "$ENV{OFSL_PYTHON}")
    # WHY：构建调用方已显式给出 Python 时，不能被旧 CMake cache 中的 py launcher 覆盖。
    set(OFSL_BOTAN_PYTHON "$ENV{OFSL_PYTHON}" CACHE FILEPATH "Python interpreter for vendored Botan" FORCE)
elseif(DEFINED ENV{EMSDK_PYTHON} AND EXISTS "$ENV{EMSDK_PYTHON}")
    # WHY：受管 Emscripten 已携带可执行 Python；Native crypto 配置应复用它，避免隐式系统 Python 依赖。
    set(OFSL_BOTAN_PYTHON "$ENV{EMSDK_PYTHON}" CACHE FILEPATH "Python interpreter for vendored Botan" FORCE)
elseif(WIN32 AND NOT OFSL_BOTAN_PYTHON)
    if(EXISTS "$ENV{SystemRoot}/py.exe")
        set(OFSL_BOTAN_PYTHON "$ENV{SystemRoot}/py.exe")
    elseif(EXISTS "$ENV{WINDIR}/py.exe")
        set(OFSL_BOTAN_PYTHON "$ENV{WINDIR}/py.exe")
    else()
        find_program(OFSL_BOTAN_PYTHON py)
    endif()
endif()

if(NOT OFSL_BOTAN_PYTHON)
    find_package(Python3 COMPONENTS Interpreter QUIET)
    if(Python3_Interpreter_FOUND)
        set(OFSL_BOTAN_PYTHON "${Python3_EXECUTABLE}")
    elseif(NOT WIN32)
        find_program(OFSL_BOTAN_PYTHON python3)
    endif()
endif()

if(NOT OFSL_BOTAN_PYTHON)
    message(FATAL_ERROR "Python interpreter is required to configure vendored Botan")
endif()

set(_ofsl_botan_configure_cmd
    "${OFSL_BOTAN_PYTHON}"
)
if(WIN32 AND OFSL_BOTAN_PYTHON MATCHES "py(\\.exe)?$")
    list(APPEND _ofsl_botan_configure_cmd -3)
endif()

set(_ofsl_botan_os "")
set(_ofsl_botan_cc "")
set(_ofsl_botan_cpu "")
if(EMSCRIPTEN)
    set(_ofsl_botan_os "emscripten")
    set(_ofsl_botan_cc "emcc")
    set(_ofsl_botan_cpu "wasm")
elseif(WIN32)
    set(_ofsl_botan_os "windows")
    if(MSVC)
        set(_ofsl_botan_cc "msvc")
    endif()
elseif(APPLE)
    set(_ofsl_botan_os "darwin")
else()
    set(_ofsl_botan_os "linux")
endif()

set(_ofsl_botan_args
    "${OFSL_BOTAN_SOURCE_DIR}/configure.py"
    "--quiet"
    "--amalgamation"
    "--link-method=copy"
    "--name-amalgamation=${OFSL_BOTAN_AMALGAMATION_NAME}"
    "--with-build-dir=${OFSL_BOTAN_BUILD_DIR}"
    "--disable-shared-library"
    "--without-documentation"
    "--no-install-python-module"
    "--disable-asm"
    "--disable-modules=processor_rng,rdseed"
    "--without-os-features=getentropy,dev_random"
    "--build-targets=static"
)
if(OFSL_BOTAN_SHA256_ONLY)
    list(APPEND _ofsl_botan_args "--minimized-build" "--enable-modules=sha2_32")
endif()
if(_ofsl_botan_os)
    list(APPEND _ofsl_botan_args "--os=${_ofsl_botan_os}")
endif()
if(_ofsl_botan_cc)
    list(APPEND _ofsl_botan_args "--cc=${_ofsl_botan_cc}")
endif()
if(_ofsl_botan_cpu)
    list(APPEND _ofsl_botan_args "--cpu=${_ofsl_botan_cpu}")
endif()
if(UNIX AND NOT EMSCRIPTEN)
    list(APPEND _ofsl_botan_args "--extra-cxxflags=-fPIC")
endif()
if(MSVC)
    set(_ofsl_botan_msvc_runtime "MT")
    if((NOT CMAKE_CONFIGURATION_TYPES) AND CMAKE_BUILD_TYPE STREQUAL "Debug")
        set(_ofsl_botan_msvc_runtime "MTd")
    endif()
    list(APPEND _ofsl_botan_args "--msvc-runtime=${_ofsl_botan_msvc_runtime}")
    if((NOT CMAKE_CONFIGURATION_TYPES) AND CMAKE_BUILD_TYPE STREQUAL "Debug")
        list(APPEND _ofsl_botan_args "--debug-mode")
    endif()
endif()

file(MAKE_DIRECTORY "${OFSL_BOTAN_BUILD_DIR}")
# 相同的 amalgamation 内容保留原 mtime，避免 Native/WASM 重新配置后无效重编译。
list(APPEND _ofsl_botan_configure_cmd
    "${OFSL_ROOT}/cmake/botan_configure.py" "${OFSL_BOTAN_AMALGAMATION_NAME}")
execute_process(
    COMMAND ${_ofsl_botan_configure_cmd} ${_ofsl_botan_args}
    WORKING_DIRECTORY "${OFSL_BOTAN_BUILD_DIR}"
    RESULT_VARIABLE _ofsl_botan_configure_result
    OUTPUT_VARIABLE _ofsl_botan_configure_stdout
    ERROR_VARIABLE _ofsl_botan_configure_stderr
)
if(NOT _ofsl_botan_configure_result EQUAL 0)
    message(FATAL_ERROR
        "Botan configure failed (result=${_ofsl_botan_configure_result}; python=${OFSL_BOTAN_PYTHON}):\n"
        "${_ofsl_botan_configure_stdout}\n${_ofsl_botan_configure_stderr}")
endif()
if(NOT EXISTS "${OFSL_BOTAN_PUBLIC_INCLUDE_DIR}/botan/${OFSL_BOTAN_AMALGAMATION_NAME}.h")
    message(FATAL_ERROR "Botan amalgamation header was not generated under ${OFSL_BOTAN_PUBLIC_INCLUDE_DIR}")
endif()

if(EMSCRIPTEN)
    include("${OFSL_ROOT}/cmake/wasm.cmake")
    add_library(ofsl_botan STATIC
        "${OFSL_BOTAN_BUILD_DIR}/${OFSL_BOTAN_AMALGAMATION_NAME}.cpp"
    )
    target_compile_features(ofsl_botan PUBLIC cxx_std_20)
    ofsl_apply_wasm_path_prefix_map_options(ofsl_botan)
    target_include_directories(ofsl_botan
        PUBLIC
            "${OFSL_BOTAN_PUBLIC_INCLUDE_DIR}"
        PRIVATE
            "${OFSL_BOTAN_BUILD_DIR}"
            "${OFSL_BOTAN_BUILD_DIR}/build/include/external"
    )
    target_compile_definitions(ofsl_botan PRIVATE BOTAN_IS_BEING_BUILT)
    add_dependencies(ofsl_botan ofsl_botan_remove_legacy_archive)
    set_target_properties(ofsl_botan PROPERTIES
        ARCHIVE_OUTPUT_DIRECTORY "${OFSL_BOTAN_BUILD_DIR}"
        PREFIX ""
        SUFFIX ".lib"
        OUTPUT_NAME "botan"
    )
else()
    if(WIN32 AND MSVC)
        find_program(OFSL_BOTAN_MAKE nmake REQUIRED)
        set(_ofsl_botan_build_command "${OFSL_BOTAN_MAKE}" /F Makefile libs)
    else()
        find_program(OFSL_BOTAN_MAKE gmake make REQUIRED)
        set(_ofsl_botan_build_command "${OFSL_BOTAN_MAKE}" libs)
    endif()

    add_custom_command(
        OUTPUT "${OFSL_BOTAN_STATIC_LIBRARY}"
        COMMAND ${_ofsl_botan_build_command}
        COMMAND "${CMAKE_COMMAND}" -E rm -f "${OFSL_BOTAN_STATIC_LIBRARY}"
        COMMAND "${CMAKE_COMMAND}" -E rename "${_ofsl_botan_upstream_static_library}" "${OFSL_BOTAN_STATIC_LIBRARY}"
        DEPENDS
            "${CMAKE_CURRENT_LIST_FILE}"
            "${OFSL_BOTAN_SOURCE_DIR}/configure.py"
            "${OFSL_BOTAN_SOURCE_DIR}/.ofsl-vendor-marker.json"
            "${OFSL_ROOT}/cmake/botan_configure.py"
            "${OFSL_BOTAN_BUILD_DIR}/${OFSL_BOTAN_AMALGAMATION_NAME}.cpp"
            "${OFSL_BOTAN_PUBLIC_INCLUDE_DIR}/botan/${OFSL_BOTAN_AMALGAMATION_NAME}.h"
            ${_ofsl_botan_source_inputs}
        WORKING_DIRECTORY "${OFSL_BOTAN_BUILD_DIR}"
        VERBATIM
    )
    add_custom_target(ofsl_botan_build DEPENDS "${OFSL_BOTAN_STATIC_LIBRARY}")
    add_dependencies(ofsl_botan_build ofsl_botan_remove_legacy_archive)
    add_library(ofsl_botan STATIC IMPORTED GLOBAL)
    add_dependencies(ofsl_botan ofsl_botan_build)
    set_target_properties(ofsl_botan PROPERTIES
        IMPORTED_LOCATION "${OFSL_BOTAN_STATIC_LIBRARY}"
        INTERFACE_INCLUDE_DIRECTORIES "${OFSL_BOTAN_PUBLIC_INCLUDE_DIR}"
    )
    if(WIN32)
        set_property(TARGET ofsl_botan PROPERTY
            INTERFACE_LINK_LIBRARIES "crypt32;user32;ws2_32"
        )
    endif()
endif()

# 将构建目录交给 third_party 聚合入口，再传回 OFSL 根目录的 Runtime。
set(OFSL_BOTAN_BUILD_DIR "${OFSL_BOTAN_BUILD_DIR}" PARENT_SCOPE)
