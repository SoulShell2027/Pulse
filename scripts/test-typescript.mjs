// Some Linux distributions build Node without the native TypeScript parser.
// The workspace compiler is already locked and installed for the typecheck.
import { readFileSync } from 'node:fs'
import { createRequire, registerHooks } from 'node:module'

const fromWeb = createRequire(new URL('../apps/web/package.json', import.meta.url))
registerHooks({
  load(url, context, next) {
    if (!url.startsWith('file:') || !url.endsWith('.ts')) return next(url, context)
    const ts = fromWeb('typescript')
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    })
    return { format: 'module', source: outputText, shortCircuit: true }
  },
})
