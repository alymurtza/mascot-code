// Run by electron-builder before packing. Mascot 0.8.0 and later install only updates signed by
// the keys built into them: a build without keys would refuse every later update, so it stops
// here. MASCOT_TEST_BUILD=1 builds one anyway (for testing only, never for release).
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

exports.default = function checkUpdateKeys() {
  const { keys } = JSON.parse(readFileSync(join(__dirname, '../src/main/updateKeys.json'), 'utf8'))
  const ids = keys.map((k) => k.id)
  if (ids.includes('main') && ids.includes('emergency')) return
  const why = `src/main/updateKeys.json needs the main and emergency keys (has: ${ids.join(', ') || 'none'}). Make them with scripts/update-signing.ts new-key.`
  if (process.env.MASCOT_TEST_BUILD === '1') {
    console.warn(`\nTEST BUILD ONLY: ${why} This build would refuse every later update.\n`)
    return
  }
  throw new Error(why)
}
