import { run, root } from './common.mjs'
run(root + (process.platform === 'win32' ? 'dist/Pulse.exe' : 'dist/pulse'), process.argv.slice(2))
