# Publishing the TypeScript SDK

`@ghostbags/sdk` (in `sdks/ts`) is the only package that goes to npm. The other packages in this repository are private.

A maintainer publishes each version by hand. CI does not publish, and it has no npm token.

## What the package contains

- `vp pack` builds ESM files and type declarations into `sdks/ts/dist` for 4 entry points: `@ghostbags/sdk`, `@ghostbags/sdk/actions`, `@ghostbags/sdk/chains` and `@ghostbags/sdk/prover-worker`.
- `"sideEffects": false` lets a bundler remove the exports that an app does not import.
- The tarball has `package.json`, `README.md` and `dist/` only.
- Workspace packages, for example `@ghostbags/crypto`, are private and never go to npm. `vp pack` bundles their code into `dist` (`deps.alwaysBundle` in `sdks/ts/vite.config.ts`). So a workspace package is a `devDependency` of the SDK.
- Other libraries stay outside the bundle. Each one that `dist` imports is a `dependency` of the SDK with an exact version. This includes `@orbinum/crypto` when the SDK uses code from `@ghostbags/crypto`. The `@orbinum/crypto` package holds its WASM file and its license, and the app's bundler loads the WASM file from that package. The SDK does not copy the WASM file.

`vp run @ghostbags/sdk#test:package` checks all of this on a real tarball. It packs the SDK, installs the tarball in a new project with npm, and then:

- checks that the version is `0.0.x`, that every dependency has an exact version, and that no `workspace:` or `catalog:` version is left,
- checks that `dist` imports only the declared dependencies, and no `@ghostbags/*` package and no `node:` module,
- imports the 4 entry points in Node.js and compares their exports with the source,
- type-checks a strict TypeScript project that uses the package,
- bundles `@ghostbags/sdk`, `@ghostbags/sdk/actions` and `@ghostbags/sdk/chains` for the browser with Vite, and checks that a bundle that imports only a chain does not contain the client or the errors,
- bundles a page and a prover worker that imports `@ghostbags/sdk/prover-worker`, and checks that the worker is a separate file.

CI runs this check on each push to `main`, and on each pull request that changes the TypeScript packages or the lockfile.

## Versions

Versions `0.0.x` are pre-releases for X Layer testnet. To release a new version, change `"version"` in `sdks/ts/package.json` in a pull request, and merge it. npm never accepts the same version 2 times.

## What you need

- An npm account with two-factor authentication, and the role "developer" or higher in the `ghostbags` npm organization. If the organization does not exist, an owner makes it at <https://www.npmjs.com/org/create>.
- A clone of this repository on `main`, with no local changes, and the same as `origin/main`.
- The tools in the README: `vp` and `git`. `npm` comes with the Node.js that `vp` installs.

## Publish with the wizard

From the repository root:

```sh
./sdks/ts/scripts/publish.sh
```

The wizard does these stages, and it stops if one fails:

1. It checks that you are on a clean `main` that is the same as `origin/main`.
2. It checks that the version is not on npm yet, and it asks you to agree if the package has no license.
3. It runs `vp install --frozen-lockfile`, `vp check`, `vp run -r test` and `vp run @ghostbags/sdk#test:package`.
4. It checks that you are signed in to npm (`npm whoami`) and that you are in the `ghostbags` organization.
5. It runs a dry run (`vp pm publish --dry-run`), and you check the file list.
6. After you confirm, it publishes (`vp pm publish --access public`) and checks that npm shows the version.
7. If you agree, it makes and pushes the git tag `sdk-v<version>`.

## Publish by hand

These commands do the same as the wizard:

```sh
git switch main
git pull --ff-only
vp install --frozen-lockfile
vp check
vp run -r test
vp run @ghostbags/sdk#test:package

npm whoami
cd sdks/ts
vp pm publish --dry-run
vp pm publish --access public
npm view @ghostbags/sdk@<version>

git tag -a sdk-v<version> -m "@ghostbags/sdk <version>"
git push origin sdk-v<version>
```

Use `vp pm publish` (pnpm), not `npm publish`. `sdks/ts/package.json` uses `catalog:` and `workspace:` versions, and only pnpm changes them into exact versions in the tarball. The `prepack` script builds `dist` again before each pack and publish.
