// N-API adapter for the same one-pair-at-a-time interface as Windows LSFG.
// The isolated preload owns the buffers. No pixels leave the renderer.
#import <Metal/Metal.h>
#include <node_api.h>
extern void *lsfg_bridge_create(id, int, int, unsigned, int, float, int, char *,
                                int);
extern id lsfg_bridge_input(void *);
extern int lsfg_bridge_encode(void *, id);
extern id lsfg_bridge_output(void *, int);
extern void lsfg_bridge_destroy(void *);
static id<MTLDevice> device;
static id<MTLCommandQueue> queue;
static int multiplier;
static void *ctx;
static int width, height;
static uint32_t count;
static void clear(void) {
  if (ctx)
    lsfg_bridge_destroy(ctx);
  ctx = NULL;
}
static napi_value produced(napi_env env, napi_callback_info info) {
  napi_value v;
  napi_create_uint32(env, count, &v);
  return v;
}
#define FAIL(msg)                                                              \
  do {                                                                         \
    napi_throw_error(env, NULL, msg);                                          \
    return NULL;                                                               \
  } while (0)
static napi_value processFrame(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    napi_value args[9], ret;
    size_t n = 9;
    napi_get_cb_info(env, info, &n, args, NULL, NULL);
    if (!n) {
      clear();
      napi_get_undefined(env, &ret);
      return ret;
    }
    int w, h;
    bool reset;
    void *src, *dst[3];
    bool array;
    uint32_t outputs = 1;
    size_t a, b;
    if (n < 6 || napi_get_value_int32(env, args[1], &w) ||
        napi_get_value_int32(env, args[2], &h) ||
        napi_get_arraybuffer_info(env, args[3], &src, &a) ||
        napi_is_array(env, args[4], &array) ||
        napi_get_value_bool(env, args[5], &reset) || w < 1 || h < 1 ||
        w > 4096 || h > 4096 || a != w * h * 4)
      FAIL("bad frame");
    // Accept a single buffer for 2x, or one buffer per interpolation phase.
    if (array && (napi_get_array_length(env, args[4], &outputs) ||
                  outputs < 1 || outputs > 3))
      FAIL("bad output count");
    for (uint32_t i = 0; i < outputs; ++i) {
      napi_value out = args[4];
      if ((array && napi_get_element(env, args[4], i, &out)) ||
          napi_get_arraybuffer_info(env, out, &dst[i], &b) || b != a)
        FAIL("bad output buffer");
    }
    if (!ctx || w != width || h != height || multiplier != outputs + 1 || reset) {
      multiplier = outputs + 1;
      clear();
      width = w;
      height = h;
      device = MTLCreateSystemDefaultDevice();
      queue = [device newCommandQueue];
      char err[1024] = {0};
      ctx = lsfg_bridge_create(device, w, h, MTLPixelFormatRGBA8Unorm, multiplier, 1, 0,
                               err, sizeof(err));
      if (!ctx)
        FAIL(err);
      if (!queue) {
        clear();
        FAIL("metal allocation");
      }
    }
    // LSFGCore uses shared textures on Apple Silicon. Read each phase
    // straight into its pooled buffer once the GPU has finished.
    MTLRegion region = MTLRegionMake2D(0, 0, w, h);
    id<MTLTexture> input = lsfg_bridge_input(ctx);
    [input replaceRegion:region mipmapLevel:0 withBytes:src bytesPerRow:w * 4];
    id<MTLCommandBuffer> cb = [queue commandBuffer];
    if (!cb) FAIL("metal command buffer");
    int valid = lsfg_bridge_encode(ctx, cb);
    if (valid != 0 && valid != (int)outputs)
      FAIL("LSFG encode");
    [cb commit];
    [cb waitUntilCompleted];
    if (cb.error)
      FAIL(cb.error.localizedDescription.UTF8String);
    for (int i = 0; i < valid; ++i) {
      id<MTLTexture> output = lsfg_bridge_output(ctx, i);
      [output getBytes:dst[i] bytesPerRow:w * 4 fromRegion:region mipmapLevel:0];
    }
    count += 1 + valid;
    napi_get_boolean(env, valid, &ret);
    return ret;
  }
}
NAPI_MODULE_INIT() {
  napi_value f, p;
  napi_create_function(env, "generate", NAPI_AUTO_LENGTH, processFrame, NULL,
                       &f);
  napi_create_function(env, "produced", NAPI_AUTO_LENGTH, produced, NULL, &p);
  napi_set_named_property(env, f, "produced", p);
  return f;
}
