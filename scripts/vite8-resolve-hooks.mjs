// Resolve hook (runs on Node's hooks thread via module.register): the Medusa
// 2.23 admin toolchain builds with vite 8, which @medusajs/admin-bundler nests
// at node_modules/@medusajs/admin-bundler/node_modules/vite. But npm hoists
// @vitejs/plugin-react and @tailwindcss/vite to the ROOT node_modules, where
// they resolve "vite" to the project's own devDependency (vite 7). plugin-react
// 6.x imports "vite/internal", a subpath that only exists in vite 8's exports
// map, so `medusa build` dies with ERR_PACKAGE_PATH_NOT_EXPORTED before the
// admin bundle is ever compiled.
//
// We cannot bump the root vite devDependency (the dependabot contract forbids
// dependency/lockfile changes), so for the duration of `medusa build` /
// `medusa develop` we redirect bare "vite" specifiers coming from those two
// packages to the vite 8 copy admin-bundler already ships. admin-bundler's own
// "vite" import keeps resolving normally to that same nested copy, so the whole
// toolchain shares one vite instance.

const VITE8_DIST_NODE = new URL(
  '../node_modules/@medusajs/admin-bundler/node_modules/vite/dist/node/',
  import.meta.url
)

// Packages hoisted to root node_modules that must see vite 8, not the root
// vite 7 devDependency. plugin-react needs "vite/internal"; @tailwindcss/vite
// calls vite-8-only config APIs against whatever "vite" it resolves.
const VITE8_IMPORTERS = ['@vitejs/plugin-react/', '@tailwindcss/vite/']

const SUBPATH_FILES = {
  'vite': 'index.js',
  'vite/internal': 'internal.js',
}

export async function resolve(specifier, context, nextResolve) {
  if (
    (specifier === 'vite' || specifier.startsWith('vite/')) &&
    context.parentURL &&
    VITE8_IMPORTERS.some((pkg) => context.parentURL.includes(`/node_modules/${pkg}`))
  ) {
    const file = SUBPATH_FILES[specifier]
    if (file) {
      return { url: new URL(file, VITE8_DIST_NODE).href, shortCircuit: true }
    }
  }
  return nextResolve(specifier, context)
}
