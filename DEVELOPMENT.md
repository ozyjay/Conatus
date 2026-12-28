# Developing Conatus

## Set up the checkout

Use Node.js 24.15.0 or later in the 24.x line and desktop VS Code 1.90 or later. From the repository root, install the locked dependencies and run the baseline checks.

```sh
npm ci
npm run check
```

Follow the repository conventions in [AGENTS.md](AGENTS.md). For Python tooling, use `python3` from the active pyenv version.

## Run and debug in VS Code

1. Open the Conatus checkout in VS Code. Select **Run and Debug → Run Conatus** and press **F5**. The [launch configuration](.vscode/launch.json) bundles the extension and sidebar before opening an Extension Development Host with the debugger attached.
2. Open Conatus from the Activity Bar in the development host. Use local rules to exercise Effort Check without signing in. For live Work tests, open one trusted local folder in the development host and connect to Codex. See [provider setup](docs/providers.md).
3. Use breakpoints and the Debug Console in the original window. In the development host, open **View → Output** and select **Conatus** for extension logs. Run **Conatus: Show Codex Diagnostics** to check runtime selection and startup failures.
4. Restart **Run Conatus** after editing source so the launch task rebuilds both bundles. Verify live changes in the development host before packaging.

To test Apple Foundation Models, use an Apple silicon Mac with Xcode 27, macOS 26 or later and Apple Intelligence enabled. Run `npm run vscode:prepublish` before F5 to compile the Swift helper.

## Check changes

| Command | What it checks or builds |
| --- | --- |
| `npm run check` | Both TypeScript projects and the full Node.js test suite. |
| `npm run typecheck` | Handwritten JavaScript in `src/`, `media/`, `native/`, `scripts/` and `test/` with strict null checking. The [strict project](tsconfig.strict.json) also rejects implicit `any` in the modules it covers. |
| `npm test` | The full automated test suite. |
| `node --test test/composer.test.mjs` | An example of running one test file. |
| `node --test test/dependencies.test.cjs` | Import boundaries, missing modules and dependency cycles. |
| `npm run bundle` | The extension host bundle in `dist/` and sidebar bundles in `media/generated/`. |

After changing element IDs or tags in `media/index.html`, run `node scripts/sidebar-types.cjs` to update `media/sidebar.d.ts`.

For a Codex runtime smoke test with an isolated local provider, run `node scripts/smoke.cjs /path/to/installed/openai.chatgpt-extension`. Omit the path to test standalone discovery. For terminal workflows and provider comparisons, see the [Cona CLI guide](docs/cli.md) and [benchmark procedure](docs/benchmarks.md).

## Find the right code

- The extension starts in `src/extension.cjs` and the sidebar in `media/view.mjs`. See the [source layout](docs/architecture.md#source-layout) and [dependency boundaries](docs/architecture.md#dependency-boundaries).
- Before changing mode routing, the composer or draft assessment, read the [Effort Check UX spec](docs/effort-check.md). Use the [Effort Check review skill](.agents/skills/effort-check-review/SKILL.md) for assessment, recommendations and the composer control.
- For task recovery or review changes, see [saved task recovery](docs/architecture.md#saved-task-recovery).
- For App Server changes, check the public documentation and the schema for the CLI version under test. On Apple silicon, `npm run protocol:generate` refreshes the tracked declarations from the pinned CLI. Review the generated changes with the runtime pin. See [runtime and protocol](docs/architecture.md#runtime-and-protocol).

## Package a preview

`npm run package` runs the checks, builds and verifies the portable VSIX and, on Apple silicon, builds and verifies the native VSIX. The verified packages are written to the repository root. Use `npm run package -- --portable` to build only the portable preview without Xcode.

For a new test release, update `CHANGELOG.md` and run `npm run package:next`. This runs the tests and bumps the patch version in `package.json` and `package-lock.json` before packaging. It creates no Git commit or tag. If packaging fails after the bump, retry with `npm run package` to reuse that version.

To build a separately named Apple silicon diagnostic snapshot, run the following. Its logging comes from the current working tree.

```sh
npm run check
mkdir -p out
npx vsce package --target darwin-arm64 --pre-release --out out/conatus-diagnostics.vsix
```

See [preview and diagnostic builds](docs/installation.md#preview-and-diagnostic-builds) for package selection and installation.

## Publish to Visual Studio Marketplace

In [Marketplace publisher management](https://marketplace.visualstudio.com/manage/publishers/), open **CrunchyCodes → Trusted Publishing** and create a policy for owner `ozyjay`, repository `Conatus` and workflow `publish.yml`. Leave the environment field blank. GitHub Actions exchanges its OpenID Connect token for a short-lived publishing credential. [Microsoft Trusted Publishing setup](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#publish-with-github-actions-and-trusted-publishing)

With the GitHub CLI signed in, run the following from a clean `main` checkout that includes the latest `origin/main` commits.

```sh
npm run release
```

This bumps the patch version, commits the two package manifests, pushes `main` and dispatches the publishing workflow for that commit. The default channel is pre-release. Use `npm run release -- --stable` for the stable channel. Pass `minor` or `major` after `--` to choose another bump. If you use `--stable`, put it before the bump type.

To publish a version you have already committed or to retry a failed release after checking the Actions run, use `npm run release -- current` for pre-release or `npm run release -- --stable current` for stable.

In **Actions → Marketplace release → Run workflow**, select `main` and enter the version from `package.json`. Leave **Publish** clear to check and build the portable and Apple silicon VSIX files. Select **Publish** to upload both builds. The **Publish to the pre-release channel** option defaults to on. For a stable release, commit a fresh version and clear that option. Check the [Marketplace listing](https://marketplace.visualstudio.com/items?itemName=crunchycodes.conatus) after the workflow succeeds.
