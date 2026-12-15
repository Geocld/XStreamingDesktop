// Node 22.18+ can load the type-only syntax in cadence.ts.
const assert = require('node:assert/strict')
const { Cadence } = require('../main/cadence.ts')
const detector = new Cadence()
let time = 0
function feed(kind, frames = 90, interval = 1000 / 60) {
  const probe = new Uint8Array(400)
  for (let i = 0; i < frames; ++i) {
    const pos = kind === 0 ? 0 : kind === 30 ? Math.floor(i / 2) : i
    probe.fill(10 + i % 3)
    probe.fill(180 + i % 2, 8 * (pos % 40), 8 * (pos % 40) + 40)
    time += interval + (i % 2 ? 0.7 : -0.7)
    detector.add(time, probe)
  }
  return detector.detected
}
assert.equal(feed(0), 0, 'wait for motion')
assert.equal(feed(30), 30, 'repeated frames with compression noise')
assert.equal(feed(0), 30, 'freeze holds the previous decision')
assert.equal(feed(60), 60, 'return to full rate')
assert.equal(feed(30, 8), 60, 'a short run of repeats does not flip the estimate')
assert.equal(feed(30), 30, 'detect sustained repeats')
time += 2000
assert.equal(feed(0), 0, 'discontinuity clears old votes')
assert.equal(feed(60, 60, 1000 / 30), 30, 'native 30 fps transport')
detector.reset()
assert.equal(detector.detected, 0)
console.log('Cadence tests passed')
