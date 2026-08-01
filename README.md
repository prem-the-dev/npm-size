# npm-size

[![CI](https://github.com/prem-the-dev/npm-size/actions/workflows/ci.yml/badge.svg)](https://github.com/prem-the-dev/npm-size/actions/workflows/ci.yml)

**Find the space hogs in `node_modules`.** npm-size walks your `node_modules`
tree and reports disk usage attributed to each top-level package, so you can
see at a glance which dependency is eating your disk.

Zero runtime dependencies. Node.js >= 18.

## Install

```sh
npm install -g npm-size
# or run without installing:
npx npm-size
```

## Usage

```sh
npm-size [options] [path]
```

`path` defaults to `./node_modules`. You can pass either a project directory
(its `node_modules` is used automatically) or a `node_modules` directory
directly:

```sh
npm-size                          # ./node_modules
npm-size .                        # project dir -> ./node_modules
npm-size /path/to/project         # /path/to/project/node_modules
npm-size /path/to/project/node_modules
```

### Options

| Option         | Description                                        |
| -------------- | -------------------------------------------------- |
| `--top <n>`    | Show the top N packages (default: 15)              |
| `--sort <key>` | Sort by `size` (default, largest first) or `name`  |
| `--json`       | Output JSON instead of the table                   |
| `--no-color`   | Disable ANSI colors                                |
| `--no-scoped`  | Exclude `@`-prefixed (scoped) packages             |
| `--no-hidden`  | Exclude hidden (dot-prefixed) entries at any depth |
| `-h, --help`   | Show help                                          |
| `-v, --version`| Show the version                                   |

### Example output

<!-- EXAMPLE -->

```text
Package       Size
──────────────────
pkg-a        150 B
@scope/b      30 B
Total        180 B

node_modules total size: 180 B
```

### JSON output

```sh
npm-size --json
```

```json
{
  "packages": [
    { "name": "pkg-a", "bytes": 150 },
    { "name": "@scope/b", "bytes": 30 }
  ],
  "totalShown": 180,
  "totalBytes": 180,
  "top": 15,
  "sort": "size"
}
```

## How attribution works

Every file under `node_modules` is charged to the **top-level package** that
contains it — the first path segment under `node_modules`:

- `node_modules/a/lib/x.js` → charged to `a`
- `node_modules/a/node_modules/b/lib/y.js` → charged to `a` (nested
  `node_modules` belongs to its host package)
- `node_modules/@scope/pkg/...` → charged to `@scope/pkg` as a single package
  (the scope directory itself is not a package)

Entries that are **never** counted:

- `node_modules/.bin` and any other dot-prefixed entry at the top level
  (e.g. `.cache`, `.package-lock.json`)
- Directory symlinks — never followed, so `npm link` / junction-style layouts
  are not walked or double-counted

With `--no-hidden`, dot-prefixed entries are skipped **at any depth**
(e.g. a `.cache` directory inside a package).

Sizes are the on-disk byte counts of regular files (`lstat`), summed per
package.

## Why there is no `--no-dev`

npm-size cannot reliably tell devDependencies from production dependencies by
looking at the filesystem: `node_modules` does not record whether a package was
installed as a dev dependency, and nested dependencies make the distinction
even murkier. For a dev/prod breakdown use `npm ls --omit=dev --json` (or
`npm ci --omit=dev` in CI). Instead, npm-size offers filters that *are*
reliable from disk: `--no-scoped` and `--no-hidden`.

## Exit codes

| Code | Meaning                       |
| ---- | ----------------------------- |
| 0    | Success                       |
| 1    | `node_modules` not found      |
| 2    | Usage error                   |

## Development

```sh
npm install
npm test        # build + node:test suite
```

## License

MIT © 2026 Premkumar M
