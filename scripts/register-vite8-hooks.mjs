// Entrypoint for `node --import`: registers scripts/vite8-resolve-hooks.mjs on
// Node's module-customization hooks thread. See that file for why it exists.
import { register } from 'node:module'

register('./vite8-resolve-hooks.mjs', import.meta.url)
