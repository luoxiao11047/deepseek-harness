import { clientBundle } from '../tsdown.client.ts'

const bundle = clientBundle(import.meta.dirname, ['lib/types/index.js'])

// Explicit Rolldown input keeps CJS output on browser exports during dependency resolution.
export default (options: Parameters<typeof bundle>[0]) => bundle(options).map(config => config.platform === 'browser' ? {
  ...config,
  inputOptions: { ...config.inputOptions, platform: 'browser' },
} : config)
