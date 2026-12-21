const assert = require('node:assert/strict')
const { advanceDisplayClock, lsfgMultiplier, lsfgPhases } = require('../main/lsfgFrames.ts')
for (const [hz, fps, expected] of [
  [0, 30, 2], [60, 30, 2], [90, 30, 3], [119.88, 30, 4], [144, 30, 4],
  [120, 60, 2], [180, 60, 3], [240, 60, 4]
]) {
  assert.equal(lsfgMultiplier(0, fps, hz), expected)
  assert.equal(lsfgMultiplier(99, fps, hz), expected)
  for (const n of [2, 3, 4]) assert.equal(lsfgMultiplier(n, fps, hz), n)
}
assert.deepEqual(lsfgPhases(4, 30, 120), [1, 2, 3, 4])
assert.deepEqual(lsfgPhases(3, 30, 90), [1, 2, 3])
assert.deepEqual(lsfgPhases(4, 30, 60), [2, 4])
assert.deepEqual(lsfgPhases(3, 30, 60), [2, 3])
assert.deepEqual(lsfgPhases(2, 60, 60), [2])

for (const hz of [60, 75, 90, 119.88, 144, 165]) {
  for (const rate of [60, 90, 120]) {
    const period = 1000 / rate
    let last = -Infinity, draws = 0
    for (let i = 0; i < Math.round(10 * hz); ++i) {
      const now = i * 1000 / hz
      if (now - last < period - 1) continue
      last = advanceDisplayClock(last, now, period, hz)
      draws++
    }
    assert.ok(Math.abs(draws - 10 * Math.min(hz, rate)) <= 2, [hz, rate, draws].join('/'))
    assert.ok(advanceDisplayClock(last, 15000, period, hz) >= 15000 - period)
  }
}
