cmake_minimum_required(VERSION 3.16)
project(xstreaming-vulkan LANGUAGES C CXX)
set(src "${CMAKE_CURRENT_SOURCE_DIR}/../build/lsfg-vk-mit")
set(core "${src}/framegen")
file(GLOB sources "${core}/src/core/*.cpp" "${core}/src/common/*.cpp"
    "${core}/src/pool/*.cpp" "${core}/v3.1_src/shaders/*.cpp")
add_executable(lsfg-worker worker.cpp ${sources}
    "${core}/src/thirdparty/volk.c" "${core}/v3.1_src/context.cpp"
    "${src}/src/extract/dll.cpp" "${src}/src/extract/extract.cpp")
target_compile_features(lsfg-worker PRIVATE cxx_std_20)
target_include_directories(lsfg-worker PRIVATE "${core}/include/thirdparty"
    "${core}/include" "${core}/v3.1_include" "${src}/include")
target_link_libraries(lsfg-worker PRIVATE ${CMAKE_DL_LIBS})
