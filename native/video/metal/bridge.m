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
static id<MTLBuffer> upload, download;
static void *ctx;
static int width, height;
static uint32_t count;
static void clear(void) {
  if (ctx)
    lsfg_bridge_destroy(ctx);
  ctx = NULL;
  upload = nil;
  download = nil;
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
    void *src, *dst;
    size_t a, b;
    if (n < 6 || napi_get_value_int32(env, args[1], &w) ||
        napi_get_value_int32(env, args[2], &h) ||
        napi_get_arraybuffer_info(env, args[3], &src, &a) ||
        napi_get_arraybuffer_info(env, args[4], &dst, &b) ||
        napi_get_value_bool(env, args[5], &reset) || w < 1 || h < 1 ||
        w > 4096 || h > 4096 || a != w * h * 4 || b != a)
      FAIL("bad frame");
    if (!ctx || w != width || h != height || reset) {
      clear();
      width = w;
      height = h;
      device = MTLCreateSystemDefaultDevice();
      queue = [device newCommandQueue];
      char err[1024] = {0};
      ctx = lsfg_bridge_create(device, w, h, MTLPixelFormatRGBA8Unorm, 2, 1, 0,
                               err, sizeof(err));
      if (!ctx)
        FAIL(err);
      upload = [device newBufferWithLength:a
                                   options:MTLResourceStorageModeShared];
      download = [device newBufferWithLength:a
                                     options:MTLResourceStorageModeShared];
      if (!upload || !download || !queue) {
        clear();
        FAIL("metal allocation");
      }
    }
    memcpy(upload.contents, src, a);
    id<MTLCommandBuffer> cb = [queue commandBuffer];
    id<MTLBlitCommandEncoder> blit = [cb blitCommandEncoder];
    if (!blit) FAIL("metal upload");
    MTLSize size = MTLSizeMake(w, h, 1);
    MTLOrigin origin = MTLOriginMake(0, 0, 0);
    [blit copyFromBuffer:upload
               sourceOffset:0
          sourceBytesPerRow:w * 4
        sourceBytesPerImage:a
                 sourceSize:size
                  toTexture:lsfg_bridge_input(ctx)
           destinationSlice:0
           destinationLevel:0
          destinationOrigin:origin];
    [blit endEncoding];
    int valid = lsfg_bridge_encode(ctx, cb);
    if (valid < 0)
      FAIL("LSFG encode");
    if (valid) {
      blit = [cb blitCommandEncoder];
      if (!blit) FAIL("metal download");
      [blit copyFromTexture:lsfg_bridge_output(ctx, 0)
                       sourceSlice:0
                       sourceLevel:0
                      sourceOrigin:origin
                        sourceSize:size
                          toBuffer:download
                 destinationOffset:0
            destinationBytesPerRow:w * 4
          destinationBytesPerImage:a];
      [blit endEncoding];
    }
    [cb commit];
    [cb waitUntilCompleted];
    if (cb.error)
      FAIL(cb.error.localizedDescription.UTF8String);
    if (valid)
      memcpy(dst, download.contents, a);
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
