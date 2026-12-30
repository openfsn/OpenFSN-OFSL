cmake_minimum_required(VERSION 3.24)
project(ofsl_network_server_example LANGUAGES CXX)

find_package(OpenFSNOFSLNetwork CONFIG REQUIRED)

add_executable(ofsl_network_server_example main.cpp)
ofsl_network_copy_runtime_dll(ofsl_network_server_example)
target_compile_features(ofsl_network_server_example PRIVATE cxx_std_20)
target_compile_options(ofsl_network_server_example PRIVATE $<$<CXX_COMPILER_ID:MSVC>:/utf-8>)
target_link_libraries(ofsl_network_server_example PRIVATE "$<IF:$<PLATFORM_ID:Linux>,ofsl_network_server_shared,ofsl_network_server_static>")
set_target_properties(ofsl_network_server_example PROPERTIES
  OUTPUT_NAME "ofsl_network_server_example"
  MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
