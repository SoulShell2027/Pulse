import { run, goDir, pnpm } from './common.mjs'
pnpm('typecheck')
run('go', ['vet', './...'], goDir)
run('go', ['test', '-count=1', './...'], goDir)
