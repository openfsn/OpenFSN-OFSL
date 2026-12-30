cmake_minimum_required(VERSION 3.24)
project(ofsl_deferred_callback_fixture LANGUAGES C CXX)

if(NOT EMSCRIPTEN)
    message(FATAL_ERROR "deferred callback fixture requires the existing Emscripten toolchain")
endif()
if(NOT DEFINED OFSL_GENERATED_OUTPUT_ROOT OR "${OFSL_GENERATED_OUTPUT_ROOT}" STREQUAL "")
    message(FATAL_ERROR "OFSL_GENERATED_OUTPUT_ROOT is required")
endif()
if(NOT DEFINED OFSL_OUTPUT_BASE_ROOT OR "${OFSL_OUTPUT_BASE_ROOT}" STREQUAL "")
    message(FATAL_ERROR "OFSL_OUTPUT_BASE_ROOT is required")
endif()

get_filename_component(OFSL_ROOT "${CMAKE_CURRENT_LIST_DIR}/../../../.." ABSOLUTE)
file(REAL_PATH "${OFSL_ROOT}/temp" _ofsl_temp_root)
file(REAL_PATH "${OFSL_GENERATED_OUTPUT_ROOT}" _ofsl_generated_root)
file(REAL_PATH "${OFSL_OUTPUT_BASE_ROOT}" _ofsl_output_base_root)
cmake_path(IS_PREFIX _ofsl_temp_root "${_ofsl_generated_root}" NORMALIZE _ofsl_generated_in_temp)
cmake_path(IS_PREFIX _ofsl_temp_root "${_ofsl_output_base_root}" NORMALIZE _ofsl_output_base_in_temp)
if(NOT _ofsl_generated_in_temp OR NOT _ofsl_output_base_in_temp
    OR _ofsl_generated_root STREQUAL _ofsl_temp_root OR _ofsl_output_base_root STREQUAL _ofsl_temp_root)
    message(FATAL_ERROR "deferred callback fixture generated output must remain under OFSL_ROOT/temp")
endif()

include("${OFSL_ROOT}/cmake/ofsl-module.cmake")
include("${OFSL_ROOT}/cmake/wasm.cmake")

add_executable(ofsl_deferred_callback_probe
    "${OFSL_GENERATED_OUTPUT_ROOT}/cpp/language/language_c_api.cpp"
    "${OFSL_GENERATED_OUTPUT_ROOT}/deferred_callback_probe.cpp")
ofsl_apply_module_includes(ofsl_deferred_callback_probe language)

set(OFSL_DEFERRED_CALLBACK_WASM_EXPORTS
    _ofsn_alloc
    _ofsn_free
    _ofsn_status_name_get
    _ofsn_status_message_get
    _ofsn_language_create
    _ofsn_language_destroy
    _ofsn_language_trans_operation_start
    _ofsn_language_trans_operation_request_take
    _ofsn_language_trans_operation_complete
    _ofsn_language_trans_operation_poll
    _ofsn_language_trans_operation_take
    _ofsn_language_trans_operation_cancel
    _ofsn_language_trans_operation_destroy
    _ofsl_deferred_callback_probe_set_scope
    _ofsl_deferred_callback_probe_reentry_status
    _ofsl_deferred_callback_probe_reentry_count)
ofsl_configure_wasm_target(ofsl_deferred_callback_probe OFSL_DEFERRED_CALLBACK_WASM_EXPORTS "HEAPU8")
ofsl_set_output_dirs(ofsl_deferred_callback_probe "${OFSL_GENERATED_OUTPUT_ROOT}/wasm/deferred-callback")
set_target_properties(ofsl_deferred_callback_probe PROPERTIES
    OUTPUT_NAME "deferred_callback_probe"
    SUFFIX ".mjs")
