cmake_minimum_required(VERSION 3.20)
project(triomesh_engine_contract VERSION 1.0.0 LANGUAGES C CXX)

option(TRIOMESH_BUILD_TESTS "Build native engine contract tests" ON)

add_library(triomesh_engine STATIC src/engine.cpp)
target_include_directories(triomesh_engine PUBLIC include)
target_compile_features(triomesh_engine PUBLIC cxx_std_17)
set_target_properties(triomesh_engine PROPERTIES
    CXX_EXTENSIONS OFF
    POSITION_INDEPENDENT_CODE ON
)

if(MSVC)
    target_compile_options(triomesh_engine PRIVATE /W4 /WX)
else()
    target_compile_options(triomesh_engine PRIVATE -Wall -Wextra -Wpedantic -Werror)
endif()

if(TRIOMESH_BUILD_TESTS)
    enable_testing()
    find_package(Threads REQUIRED)

    add_executable(triomesh_engine_contract_tests tests/engine-contract.test.cpp)
    target_link_libraries(triomesh_engine_contract_tests PRIVATE triomesh_engine Threads::Threads)
    target_compile_features(triomesh_engine_contract_tests PRIVATE cxx_std_17)
    add_test(NAME triomesh_engine_contract COMMAND triomesh_engine_contract_tests)

    add_executable(triomesh_engine_mesh_tests tests/engine-mesh.test.cpp)
    target_link_libraries(triomesh_engine_mesh_tests PRIVATE triomesh_engine Threads::Threads)
    target_compile_features(triomesh_engine_mesh_tests PRIVATE cxx_std_17)
    add_test(NAME triomesh_engine_mesh COMMAND triomesh_engine_mesh_tests)

    add_executable(triomesh_engine_c_abi_tests tests/engine-header-c-abi.c)
    target_link_libraries(triomesh_engine_c_abi_tests PRIVATE triomesh_engine)
    set_target_properties(triomesh_engine_c_abi_tests PROPERTIES LINKER_LANGUAGE CXX)
    add_test(NAME triomesh_engine_c_abi COMMAND triomesh_engine_c_abi_tests)
endif()
