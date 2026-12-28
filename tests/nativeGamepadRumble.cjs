// Node 22.18+. Verify native gamepad rumble silently ignores unsupported trigger/body rumble during streaming.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const { dirname, resolve } = require("node:path");
const { fileURLToPath, pathToFileURL } = require("node:url");

if (typeof Module.registerHooks === "function") {
  Module.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
        const candidate = resolve(dirname(fileURLToPath(context.parentURL)), `${specifier}.ts`);
        if (fs.existsSync(candidate)) {
          return nextResolve(pathToFileURL(candidate).href, context);
        }
      }
      return nextResolve(specifier, context);
    },
  });
}

globalThis.__non_webpack_require__ = require;
const { NativeGamepadServiceImpl } = require("../main/gamepad/nativeGamepadService.ts");

function createServiceWithMockController({
  hasRumble = true,
  hasRumbleTriggers = false,
  rumbleImpl = () => {},
  rumbleTriggersImpl = () => {},
} = {}) {
  const service = new NativeGamepadServiceImpl();
  const calls = { rumble: [], rumbleTriggers: [] };
  const controller = {
    closed: false,
    hasLed: false,
    hasRumble,
    hasRumbleTriggers,
    axes: {},
    buttons: {},
    rumble(low, high, durationMs) {
      calls.rumble.push({ low, high, durationMs });
      return rumbleImpl(low, high, durationMs);
    },
    rumbleTriggers(left, right, durationMs) {
      calls.rumbleTriggers.push({ left, right, durationMs });
      return rumbleTriggersImpl(left, right, durationMs);
    },
    on() {},
    close() {
      this.closed = true;
    },
  };

  service.controllerEntries.set("0", {
    deviceId: "0",
    device: { id: 0, name: "Xbox One S Controller (Linux xone evdev)" },
    controller,
    joystick: null,
    axes: {
      leftStickX: 0,
      leftStickY: 0,
      rightStickX: 0,
      rightStickY: 0,
      leftTrigger: 0,
      rightTrigger: 0,
    },
    buttons: {},
    triggerNormalizers: {},
    triggerBindings: {},
  });
  service.activeDeviceId = "0";

  return { service, calls };
}

async function main() {
  // 1. Gameplay vibration on a controller with main rumble but WITHOUT trigger rumble (Issue #68 / Linux evdev):
  //    xstreaming-player sends suppressTransientErrors: true (and no deviceId).
  {
    const { service, calls } = createServiceWithMockController({
      hasRumble: true,
      hasRumbleTriggers: false,
    });
    const logsBefore = service.getSnapshot().logs.length;

    const trigResult = service.rumbleTriggers({
      left: 0.75,
      right: 0.5,
      durationMs: 60,
      suppressTransientErrors: true,
    });
    assert.equal(trigResult.ok, true);
    assert.equal(trigResult.ignored, true);
    assert.equal(trigResult.reason, "unsupported");
    assert.equal(calls.rumbleTriggers.length, 0);
    assert.equal(calls.rumble.length, 0, "must not emulate trigger rumble onto body motors");
    assert.equal(service.getSnapshot().logs.length, logsBefore, "must not spam logs on 60Hz stream packets");

    // Main rumble must continue to work normally alongside ignored trigger rumble.
    const bodyResult = service.rumble({ low: 0.8, high: 0.4, durationMs: 120 });
    assert.equal(bodyResult.ok, true);
    assert.equal(calls.rumble.length, 1);
    assert.deepEqual(calls.rumble[0], { low: 0.8, high: 0.4, durationMs: 120 });

    // Explicit diagnostic tester call (deviceId specified, suppressTransientErrors omitted) still throws so UI toast works.
    assert.throws(
      () => service.rumbleTriggers({ deviceId: "0", left: 1, right: 1, durationMs: 1000 }),
      /Selected native controller does not support trigger rumble\./
    );
  }

  // 2. SDL driver reports hasRumbleTriggers=true initially, but throws "That operation is not supported" at runtime.
  {
    const { service } = createServiceWithMockController({
      hasRumble: true,
      hasRumbleTriggers: true,
      rumbleTriggersImpl() {
        throw new Error("SDL_JoystickRumbleTriggers(0) error: That operation is not supported");
      },
    });
    const res = service.rumbleTriggers({
      left: 0.6,
      right: 0.6,
      durationMs: 50,
      suppressTransientErrors: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.ignored, true);
    assert.equal(res.reason, "unsupported");
  }

  // 3. Controller without ANY rumble motors (or disconnected mid-stream) during gameplay (no explicit deviceId).
  {
    const { service } = createServiceWithMockController({
      hasRumble: false,
      hasRumbleTriggers: false,
    });
    const bodyRes = service.rumble({ low: 1, high: 1, durationMs: 100 });
    assert.equal(bodyRes.ok, true);
    assert.equal(bodyRes.ignored, true);
    assert.equal(bodyRes.reason, "unsupported");

    const emptyService = new NativeGamepadServiceImpl();
    assert.equal(emptyService.rumble({ low: 1, high: 1, durationMs: 100 }).reason, "no_controller");
    assert.equal(
      emptyService.rumbleTriggers({ left: 1, right: 1, durationMs: 100, suppressTransientErrors: true }).reason,
      "no_controller"
    );
  }

  // 4. Controller WITH native trigger rumble works normally.
  {
    const { service, calls } = createServiceWithMockController({
      hasRumble: true,
      hasRumbleTriggers: true,
    });
    const res = service.rumbleTriggers({
      left: 0.9,
      right: 0.3,
      durationMs: 80,
      suppressTransientErrors: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.ignored, undefined);
    assert.equal(calls.rumbleTriggers.length, 1);
    assert.deepEqual(calls.rumbleTriggers[0], { left: 0.9, right: 0.3, durationMs: 80 });
  }

  console.log("Verified silent ignore for unsupported native trigger/body rumble during gameplay and explicit tester errors");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
