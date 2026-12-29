import { defineConfig } from 'tsup'

// One format per run (see `build` in package.json), because they differ in one thing: the
// noble packages are ES modules only, and `require()` of one fails before Node 22.12 and in
// Jest. So the CommonJS file carries them, and the ES one imports them as usual.
export default defineConfig((options) => ({
  entry: ['src/index.ts'],
  dts: true,
  noExternal: String(options.format) === 'cjs' ? [/^@noble\//] : [],
}))
