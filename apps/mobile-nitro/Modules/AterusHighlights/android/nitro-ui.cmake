set(AterusH_LEXER "${CMAKE_CURRENT_LIST_DIR}/../lexer")

add_library(AterusHighlightsLexer STATIC
  "${AterusH_LEXER}/t3_highlights.c"
  "${AterusH_LEXER}/Vendor/highlights/highlights.c"
  "${AterusH_LEXER}/Vendor/wasm2c/wasm-rt-impl.c"
  "${AterusH_LEXER}/Vendor/wasm2c/wasm-rt-mem-impl.c"
)

set_target_properties(AterusHighlightsLexer PROPERTIES
  C_STANDARD 99
  C_EXTENSIONS ON
)

target_include_directories(AterusHighlightsLexer
  PUBLIC "${AterusH_LEXER}/include"
  PRIVATE
    "${AterusH_LEXER}"
    "${AterusH_LEXER}/Vendor"
    "${AterusH_LEXER}/Vendor/highlights"
    "${AterusH_LEXER}/Vendor/wasm2c"
)

# Plain malloc memory with explicit bounds checks: no guard-page signal handlers competing with ART.
target_compile_definitions(AterusHighlightsLexer PRIVATE
  WASM_RT_USE_MMAP=0
  WASM_RT_MEMCHECK_BOUNDS_CHECK=1
  WASM_RT_SKIP_SIGNAL_RECOVERY=1
)

# Generated lexers are several times slower unoptimized, so Debug builds use -O2 too.
target_compile_options(AterusHighlightsLexer PRIVATE -O2)

target_link_libraries(AterusHighlights AterusHighlightsLexer)
