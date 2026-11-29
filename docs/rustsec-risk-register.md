# RustSec risk register

Last reviewed: 2026-11-29

Reviewed the current main dependency lock (v1.4.1, including the `url 2.5.9`
and `cookie 0.18.3` fixes). The unfiltered pinned `cargo-audit 0.22.2` report
against advisory database `3eebb903ba6c43f60c57dc0e15fa61eef06231d1`
(2026-11-28; fetched again for this review) contains **0 vulnerabilities** and
**9 informational/yanked findings**. No advisory was ignored.

For every row, ran `cargo tree --offline --locked --target
x86_64-pc-windows-msvc --invert <package>` against the current lockfile.
Only Tokio is present in the Windows target. Its advisory names Unix `AsyncFd`
constructors; that module is not compiled on Windows. The other eight packages
are absent from the Windows target. The table records these findings rather
than upgrading unrelated Linux GUI dependencies or changing runtime behavior.

| Advisory | Package | Kind | Windows reachability | Disposition |
|---|---|---|---|---|
| [RUSTSEC-2024-0370](https://rustsec.org/advisories/RUSTSEC-2024-0370.html) | `proc-macro-error 1.0.4` | unmaintained | Absent; GTK3 macros | Track upstream replacement; review by 2026-12-29 |
| [RUSTSEC-2024-0429](https://rustsec.org/advisories/RUSTSEC-2024-0429.html) | `glib 0.18.5` | unsound iterator | Absent; GTK3 | GTK3 requires this version series; review by 2026-12-29 |
| [RUSTSEC-2026-0370](https://rustsec.org/advisories/RUSTSEC-2026-0370.html) | `zvariant 5.15.0` | unmaintained | Absent; Linux D-Bus | Track upstream replacement; review by 2026-12-29 |
| [RUSTSEC-2026-0371](https://rustsec.org/advisories/RUSTSEC-2026-0371.html) | `zbus_names 4.3.4` | unmaintained | Absent; Linux D-Bus | Track upstream replacement; review by 2026-12-29 |
| [RUSTSEC-2026-0372](https://rustsec.org/advisories/RUSTSEC-2026-0372.html) | `zvariant_derive 5.15.0` | unmaintained | Absent; Linux D-Bus | Track upstream replacement; review by 2026-12-29 |
| [RUSTSEC-2026-0386](https://rustsec.org/advisories/RUSTSEC-2026-0386.html) | `tokio 1.53.1` | unsound Unix AsyncFd constructors | Tokio present; affected Unix module absent | Compatible patched version is 1.53.3; track normal dependency update; review by 2026-12-29 |
| [RUSTSEC-2026-0486](https://rustsec.org/advisories/RUSTSEC-2026-0486.html) | `rustix 1.1.5` | unsound xattr buffers | Absent | Compatible fix is 1.1.6; track normal dependency update; review by 2026-12-29 |
| [RUSTSEC-2026-0543](https://rustsec.org/advisories/RUSTSEC-2026-0543.html) | `chrono 0.4.45` | unmaintained | Absent | No patched version; track upstream replacement; review by 2026-12-29 |
| Yanked package | `async-executor 1.14.0` | yanked | Absent; Linux async/D-Bus dependencies | Locked transitive dependency; track normal update; review by 2026-12-29 |

The next review is in 30 days because the remaining findings do not affect the
shipped Windows target. Recheck immediately if the lockfile, supported platforms,
or advisory severity changes. Review dates remain strictly checked in the
separate **RustSec review deadlines** CI job. Functional tests, Python dependency
audit and secret scanning have independent matrix runs. The unfiltered RustSec
vulnerability audit remains a required release dependency; review deadlines do
not stand in for that audit.

## Updater dependency decision (2026-10-23)

This register lists only findings that remain under review. Vulnerabilities are
fixed rather than recorded here; the five reported against the unchanged v1.4.0
lockfile (first seen in CI on 2026-10-22) were resolved in
[PR #85](https://github.com/PureSaber/vault-unified/pull/85) without suppression:
`rustls-webpki` and `webpki-root-certs` were updated to patched releases, and
`zip 4.6.1` (three archive-extraction advisories, patched only in `zip >= 9`)
was removed.

`zip` is the optional default `zip` feature of `tauri-plugin-updater` (with
`tar`/`flate2` for non-Windows bundles). Every published updater release,
including 2.14.0 and 3.0.0-alpha.3, still requires `zip ^4`. On Windows the
plugin extracts only when the *downloaded bytes* are a ZIP
(`infer::archive::is_zip`), to unpack `.msi.zip`/`-setup.exe.zip` bundles. Only
bytes whose minisign signature verifies against the pinned `pubkey` reach
`install()`, and the release pipeline (`scripts/build_release_assets.py`,
`createUpdaterArtifacts: true`) signs and lists only plain `-setup.exe` and
`.msi` files; `allowed_asset` in `apps/desktop/src-tauri/src/updates.rs`
additionally rejects other URLs. The extraction path was therefore not reachable
with a validly signed update, and it is now compiled out:
`default-features = false` keeps the remaining defaults `rustls-tls` and
`system-proxy`. Signature verification (`requireSignedVersion`) runs in
`download()` independently of this feature.

The lockfile is versioned in Git and audited directly. A manually duplicated
lockfile hash in this document is no longer a gate. The download integrity check
for the audit executable stays in CI.

## Review triggers

Review these entries when the deadline arrives, when a finding becomes a
vulnerability or receives a compatible fix, when Windows reachability changes,
or when Linux delivery is added. Do not force a newer glib across incompatible
GTK3 dependencies. Update the relevant dependency normally, inspect the resolved
diff and run the audit and affected runtime checks. If ZIP or tar.gz updater
bundles are ever reintroduced, `tauri-plugin-updater` must first support a
patched `zip`.
