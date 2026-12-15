const assert = require('node:assert/strict')
const { metalMultiplier, metalPhases } = require('../main/metalFrames.ts')
for (const [hz, fps, expected] of [
  [0, 30, 2], [60, 30, 2], [90, 30, 3], [119.88, 30, 4], [144, 30, 4],
  [120, 60, 2], [180, 60, 3], [240, 60, 4]
]) {
  assert.equal(metalMultiplier(0, fps, hz), expected)
  assert.equal(metalMultiplier(99, fps, hz), expected)
  for (const n of [2, 3, 4]) assert.equal(metalMultiplier(n, fps, hz), n)
}
assert.deepEqual(metalPhases(4, 30, 120), [1, 2, 3, 4])
assert.deepEqual(metalPhases(3, 30, 90), [1, 2, 3])
assert.deepEqual(metalPhases(4, 30, 60), [2, 4])
assert.deepEqual(metalPhases(3, 30, 60), [2, 3])
assert.deepEqual(metalPhases(2, 60, 60), [2])
