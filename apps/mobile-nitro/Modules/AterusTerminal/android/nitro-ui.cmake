set(ATERUS_REPO_ROOT "${CMAKE_CURRENT_LIST_DIR}/../../../../..")
set(ATERUS_GHOSTTY_JNILIBS "${ATERUS_REPO_ROOT}/apps/mobile/modules/aterus-terminal/android/src/main/jniLibs")

add_library(aterus-ghostty-vt SHARED IMPORTED)
set_target_properties(
  aterus-ghostty-vt
  PROPERTIES IMPORTED_LOCATION "${ATERUS_GHOSTTY_JNILIBS}/${ANDROID_ABI}/libghostty-vt.so"
)

target_include_directories(
  AterusTerminal
  PRIVATE "${ATERUS_REPO_ROOT}/native/libghostty-vt/include"
)

target_link_libraries(AterusTerminal aterus-ghostty-vt log)

# AterusTerminal is linked into NitroUIRuntime as a STATIC archive without --whole-archive,
# so lld drops AterusTerminalJni.cpp.o because its Java_* JNI exports are only resolved via dlsym.
target_sources(
  NitroUIRuntime
  PRIVATE "${CMAKE_CURRENT_LIST_DIR}/src/main/cpp/AterusTerminalJni.cpp"
)
target_include_directories(
  NitroUIRuntime
  PRIVATE "${ATERUS_REPO_ROOT}/native/libghostty-vt/include"
)
target_link_libraries(NitroUIRuntime PRIVATE aterus-ghostty-vt log)
