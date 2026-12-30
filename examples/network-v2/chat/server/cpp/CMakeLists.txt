cmake_minimum_required(VERSION 3.24)
project(ofsl_network_chat_server LANGUAGES CXX)

find_package(OpenFSNOFSLNetwork CONFIG REQUIRED)

if(DEFINED OFSL_NETWORK_SERVER_PREFIX)
  unset(OpenFSNOFSLNetwork_DIR CACHE)
  find_package(OpenFSNOFSLNetwork CONFIG REQUIRED
    PATHS "${OFSL_NETWORK_SERVER_PREFIX}/lib/cmake/OpenFSNOFSLNetwork"
    NO_DEFAULT_PATH)
endif()

if(NOT TARGET ofsl_network_server_static)
  message(FATAL_ERROR "缺少公开 Network package target: ofsl_network_server_static")
endif()

add_executable(ofsl_network_chat_server main.cpp)
ofsl_network_copy_runtime_dll(ofsl_network_chat_server)
target_compile_features(ofsl_network_chat_server PRIVATE cxx_std_20)
target_compile_options(ofsl_network_chat_server PRIVATE $<$<CXX_COMPILER_ID:MSVC>:/utf-8>)
target_link_libraries(ofsl_network_chat_server PRIVATE ofsl_network_server_static)
set_target_properties(ofsl_network_chat_server PROPERTIES
  OUTPUT_NAME "ofsl_network_chat_server"
  MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
