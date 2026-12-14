#pragma once
#include <stdint.h>
#include <stddef.h>
#ifdef __cplusplus
extern "C"
#endif
char *translate_shader(const void *data, size_t size, uint32_t id, uint32_t *group);
