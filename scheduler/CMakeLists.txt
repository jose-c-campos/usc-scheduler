# Build for the C++ scheduling engine and its test harness.
#
# Production does NOT use this file: server/Dockerfile still compiles the engine
# with one g++ line over scheduler/*.cpp. This build exists for the tests (unit
# tests, sanitizer builds, the golden runner), and compiles the same sources:
# every top-level scheduler/*.cpp. Keep test code in scheduler/tests/. The
# Dockerfile's glob isn't recursive, and a second main() at the top level would
# break the production build.
#
#   cmake -S scheduler -B scheduler/build-test -DCMAKE_BUILD_TYPE=Debug -DENGINE_SANITIZE=ON
#   cmake --build scheduler/build-test -j
#   ctest --test-dir scheduler/build-test --output-on-failure
#
# macOS: libpq is keg-only in Homebrew; add -DPostgreSQL_ROOT="$(brew --prefix libpq)".
# For ENGINE_SANITIZE on macOS 26, use Homebrew's clang:
# -DCMAKE_CXX_COMPILER="$(brew --prefix llvm)/bin/clang++". Apple clang 17's
# AddressSanitizer runtime hangs at startup there (2026-12-04), before main().
cmake_minimum_required(VERSION 3.16)
project(usc_scheduler_engine LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(NOT CMAKE_BUILD_TYPE AND NOT CMAKE_CONFIGURATION_TYPES)
  set(CMAKE_BUILD_TYPE Debug CACHE STRING "Build type" FORCE)
endif()

option(ENGINE_SANITIZE "Build with AddressSanitizer, UBSan and standard-library assertions" OFF)
option(ENGINE_BUILD_TESTS "Build the GoogleTest unit tests" ON)

if(ENGINE_SANITIZE)
  if(CMAKE_CXX_COMPILER_ID STREQUAL "AppleClang")
    message(WARNING "Apple clang's AddressSanitizer hangs at startup on macOS 26. "
                    "Use -DCMAKE_CXX_COMPILER=\"$(brew --prefix llvm)/bin/clang++\".")
  endif()
  # Set before GoogleTest is fetched, so it's compiled the same way.
  # -fno-sanitize-recover makes any UBSan finding abort, so a test can't pass over it.
  add_compile_options(-fsanitize=address,undefined -fno-sanitize-recover=all -fno-omit-frame-pointer)
  add_link_options(-fsanitize=address,undefined)
  # Bounds-checked operator[] and friends: libstdc++ (Linux, CI) and libc++ (macOS).
  add_compile_definitions(_GLIBCXX_ASSERTIONS _LIBCPP_HARDENING_MODE=_LIBCPP_HARDENING_MODE_EXTENSIVE)
endif()

find_package(PostgreSQL REQUIRED)  # only libpq is needed
find_package(Threads REQUIRED)

# The same sources as the Dockerfile's `g++ ... scheduler/*.cpp`, minus main.cpp.
file(GLOB ENGINE_SOURCES CONFIGURE_DEPENDS "${CMAKE_CURRENT_SOURCE_DIR}/*.cpp")
list(REMOVE_ITEM ENGINE_SOURCES "${CMAKE_CURRENT_SOURCE_DIR}/main.cpp")

add_library(engine_core STATIC ${ENGINE_SOURCES})
target_include_directories(engine_core PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}")
target_link_libraries(engine_core PUBLIC PostgreSQL::PostgreSQL Threads::Threads)

add_executable(scheduler main.cpp)
target_link_libraries(scheduler PRIVATE engine_core)

if(ENGINE_BUILD_TESTS)
  include(FetchContent)
  # Pinned to a release tarball and its checksum, so CI can't pick up a different version.
  FetchContent_Declare(googletest
    URL https://github.com/google/googletest/releases/download/v1.18.0/googletest-1.18.0.tar.gz
    URL_HASH SHA256=6e3191c1455468b3fc35a417fb565c1c5071aee1b7e7f85e30cf48a98d37d8b5
    DOWNLOAD_EXTRACT_TIMESTAMP TRUE)
  set(INSTALL_GTEST OFF CACHE BOOL "" FORCE)
  set(BUILD_GMOCK OFF CACHE BOOL "" FORCE)
  FetchContent_MakeAvailable(googletest)

  enable_testing()
  file(GLOB UNIT_TEST_SOURCES CONFIGURE_DEPENDS "${CMAKE_CURRENT_SOURCE_DIR}/tests/unit/*.cpp")
  add_executable(engine_unit_tests ${UNIT_TEST_SOURCES})
  target_link_libraries(engine_unit_tests PRIVATE engine_core GTest::gtest_main)
  include(GoogleTest)
  gtest_discover_tests(engine_unit_tests DISCOVERY_MODE PRE_TEST)

  # The engine binary itself, still without a database. A --json search with no courses
  # (the API sending none) returns no schedules, without connecting. It used to run the
  # built-in demo courses; with no DB credentials, as here, that failed with an error.
  add_test(NAME Cli.JsonSearchWithNoCoursesReturnsNoSchedules
           COMMAND scheduler --json --semester 20271)
  set_tests_properties(Cli.JsonSearchWithNoCoursesReturnsNoSchedules PROPERTIES
    ENVIRONMENT "USC_DB_USER=;USC_DB_PASSWORD="
    PASS_REGULAR_EXPRESSION "^{\"schedules\":\\[\\]}\n$"
    FAIL_REGULAR_EXPRESSION "error")
endif()
