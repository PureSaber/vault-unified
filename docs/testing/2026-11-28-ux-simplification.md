# Saving and encrypted editor recovery

Base: `282c6e16484deb0f61949c5901105b7da5579100`.

## User-visible behavior

- Browser account creation has one explicit **Save account** action. It still obtains a state-bound preview internally. Updating an existing account displays the target and history summary before the final confirmation. Neither path asks users to certify that a website accepted a password.
- Password import keeps its summary, duplicate choices and explicit import action. The button includes add/update counts; the extra review checkbox is removed. The file-selection hint identifies plaintext CSV; the completion screen gives the cleanup action.
- Personal-editor edits are checkpointed inside the encrypted vault after a short pause in typing. Unlocking offers **Resume editing** or **Discard draft**. Recovery includes pending attachments and the original account version. A successful entry save consumes the checkpoint atomically. Explicitly discarding an edit or checkpoint removes it from the active vault.
- Creation, automatic-backup and tray copy is shorter in both languages. README links to the detailed privacy document.

## Trust and data-integrity boundaries

Drafts use the existing authenticated vault writer and optional metadata namespace `vault_unified:editor_drafts`; no encryption algorithm, key derivation, key storage, authentication policy or auto-lock deadline changes. The personal payload must already be version 3. Older payloads are never implicitly upgraded.

Only authenticated desktop requests can list, read, checkpoint or delete editor drafts. Reads use `Cache-Control: no-store`; listing returns only identifiers and timestamps. Invalid requests return generic errors without echoing input. Local writes are serialized with session locking. Browser authorization does not grant access to these endpoints.

Drafts are not account records. They are excluded from current-client computer synchronization and ordinary account exports, and retained by encrypted backups. Checkpoint writes preserve the existing atomic-write and concurrent-file checks. A failed write keeps the prior checkpoint. Up to 20 incomplete edits are retained, with an 8 MiB per-checkpoint limit; the vault writer also enforces its existing total limits.

Recovered edits carry the original `expected_updated_at`. Saving a recovered edit cannot overwrite an account changed since editing began. Queue serialization prevents a slow attachment conversion or late autosave from recreating a checkpoint after Save/discard. Manual lock and normal exit drain prior writes and encrypt the latest fields and attachments before leaving. Controls freeze while this completes. Failure keeps the edit open. Idle/system locking clears the workspace immediately without waiting for that flush. Recovery restores the last successfully encrypted checkpoint; the editor distinguishes saving, saved and failed states.

## PR #121 follow-up acceptance

Normal editor lock/exit no longer invokes the explicit-discard path. A workspace epoch prevents a delayed checkpoint response from locking or exiting a newly unlocked session. Explicit Cancel/discard still deletes the checkpoint.

Storage permissions must not be mistaken for expired authorization. The draft route now translates only session-entry `PermissionError` to 401; failed filesystem writes, pending storage recovery and concurrent-file changes return 409 while retaining the session and prior checkpoint. The durable storage journal and recovery policy are unchanged. A Windows read-only-file test verifies that the old ciphertext survives, the session remains usable, explicit storage recovery discards the uncommitted transaction, and retry then succeeds. A separate two-writer test verifies the external account write is never overwritten.

- Related backend regression: **80 passed**, including **14** draft cases.
- Focused renderer regression: **18 passed**, including idle/manual lock, latest attachment flush, failed exit/retry, system lock during a pending exit, explicit discard, browser import and the existing navigation guards.
- Real Chromium extension with an isolated live API: pair, capture/save, fill, generate/update/history, lock/resume and forget all passed. Creation saves once; updates retain their target/history confirmation.
- TypeScript lint, 18 browser-inline-worker tests, repository secret scan and generated-artifact scans passed.
- Complete follow-up renderer run: **206 passed, 1 failed** at the existing English Passkey wrong-RP response wait (expected SecurityError, still Waiting after five seconds). Both language versions then passed unchanged in a focused rerun (**2 passed**); its artifact scan passed.
- Follow-up Rust library/updater transport run: **12 passed**. The complete native desktop lifecycle passed locally, including global shortcuts, tray behavior, single instance, session/suspend notifications, sidecar shutdown and exact native-exit recovery. CI exposed a test selector that assumed only one retained checkpoint; it now captures the successful exit checkpoint's ID and locates that exact item among all retained drafts, preserving field-equality assertions.
- Follow-up Python CI on `fe2bd319`: **665 passed, 1 failed**, only the unchanged expired-register deadline check. The draft, concurrent-storage and real Windows read-only regressions passed there.

The native recovery check also waits for the exact checkpoint GET and form initialization before comparing field values. Its API response and rendered fields must both match the latest exit edit; the complete local lifecycle passed with these waits. The full remote renderer at `fe2bd319` passed all **207** cases. The separate Personal delivery workflow passed real CI-key-signed NSIS/MSI install/upgrade/retry/uninstall and installed Chrome/Edge save/fill/change/TOTP/Passkey/reconnect/revoke checks.

### Installed Windows acceptance

Built the embedded Windows WebView EXE and PyInstaller sidecar from this worktree, then bundled and silently installed an NSIS **debug acceptance build** with the separate product name `Vault Unified PR121 acceptance` and identifier `com.puresaber.vault-unified.generated-test`. The installation and generated vault/profile used isolated temporary directories. The test ran the installed EXE in place, checked the identifier and sidecar hash, then uninstalled this acceptance product.

`node apps/desktop/tests/live/draft-departure.mjs <isolated-installed-exe>` exercises real WebView2, native IPC/events and the bundled API. All eleven acceptance outcomes passed: manual latest-draft lock; idle recovery; normal native close; process restart; attachment recovery; explicit discard; Chrome and Edge import/duplicate/undo; system lock preemption of a pending exit; ignoring the late acknowledgement; exact saved-account preservation; and absence of generated plaintext in the encrypted file and browser storage. Idle time is advanced using the renderer clock; system locking sends the session notification only to the owned test process. A delayed acknowledgement is held after a real encrypted write to test the native race.

The [receipt](ux-simplification-20261128/receipt.json) records EXE/sidecar hashes. NSIS installer SHA-256: `eac921a88a24ddf84bc1566e137448c045bc88201c91c25ab41a63ceb10363fd`. Screenshot contents were marker-scanned and visually inspected.

![Installed Windows draft recovery](ux-simplification-20261128/native-encrypted-draft-recovery.png)

## Initial implementation validation

- `python -m pytest tests/test_editor_drafts.py -q`: 11 passed. Covers encrypted persistence/reopen, lock denial, browser denial, synchronization exclusion/preservation, atomic Save cleanup, failed writes, stale versions, idempotent discard, malformed/oversized input, old payloads, lock/commit races, and preservation by an ordinary older-style entry write.
- Final related backend regression (`test_editor_drafts`, `test_api_entries`, `test_generation_history`, `test_import_flow`, `test_personal_sync_replica`, `test_personal_sync_engine`): 77 passed.
- Full Python regression: 658 passed, 1 failed. The unchanged `test_rustsec_register_keeps_active_reviews_and_unfiltered_ci_audit` fails because all review deadlines in the existing risk register are 2026-11-20. The test and risk register are unchanged by this PR.
- `npm run lint` and TypeScript/Vite production build passed.
- `node --test apps/desktop/tests/browser-inline-worker.test.mjs`: 18 passed.
- `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --lib --test updater_transport --locked`: 10 unit tests and 2 updater transport tests passed. Uses the same ignored external-bin placeholder as CI; no installer was generated by this check.
- Repository secret scan passed. UI artifact scans remove any generated-secret-bearing failure context before publication.

### Renderer regression

The complete 202-test run finished with 197 passes and 5 failures. Two failures coincided with OS/network suspension (including `ERR_NETWORK_IO_SUSPENDED`); the others involved delayed cancellation/approval and teardown resource errors. Draft-list reads now cancel when their view unmounts, and a resumed editor cannot be replaced by a late recovery response.

After the final request-lifetime fixes:

- `run-ui-journeys.ps1 -TestFiles editor-draft-recovery.spec.ts,passkeys.spec.ts,personal-payload.spec.ts,uiux-refresh.spec.ts,transactional-entry-editor.spec.ts` (passed as a PowerShell array): 22 passed. Covers the real API, attachment recovery, checkpoint discard, bilingual upgrade/Passkey journeys, saved account integrity, and existing editor guards.
- Targeted checkpoint/accessibility and organization-lock rerun: 7 passed, 1 teardown resource-error failure; a subsequent focused rerun passed both language versions of the old-session-401 case and the new failed-draft-deletion lock case (3 passed). The full-run failures were all exercised successfully in these reruns.
- The failed bulk/favorite lock scenarios passed on rerun. Assertions and injected error counts remain unchanged. The follow-up above replaces the old manual-lock/discard behavior with a latest-checkpoint flush.
- Axe checks cover the editor and recovery banner; DOM checks cover identifiers, accessible destructive controls and horizontal overflow. New editor-recovery tests use no retained network trace or automatic failure screenshot. Artifact marker scans passed.

Screenshots below contain only generated labels/status; the browser password control is masked in its capture. These are renderer/extension UI checks with an isolated API, rather than an installed-app or novice-user study.

![Encrypted draft recovery](ux-simplification-20261128/encrypted-draft-recovery-en.png)

![Browser import summary](ux-simplification-20261128/browser-import-en.png)

![Browser update confirmation](ux-simplification-20261128/browser-save-zh.png)

## Dependency audit

The CI-pinned `cargo-audit 0.22.2` archive was verified against SHA-256 `0a7316540862c13d954f648917ceacca593747baed6eec180fafa590be2710ab`. Against current advisory database `3eebb903ba6c43f60c57dc0e15fa61eef06231d1`, the unchanged Cargo lockfile reports 2 vulnerabilities (`cookie 0.18.1`, RUSTSEC-2026-0594; `url 2.5.8`, RUSTSEC-2026-0592) and 8 informational warnings.

The existing local Python environment reports 14 advisories across `filelock 3.32.3`, `msgpack 1.2.1` and `setuptools 84.0.0`. This PR does not change dependency declarations or lockfiles. These existing dependency findings and the overdue RustSec review need separate maintenance; no audit suppression or deadline extension is included.

Independent inspection of [CI run 46217749249](https://github.com/PureSaber/vault-unified/actions/runs/46217749249) confirmed that desktop/native lifecycle, the complete renderer suite, and the separate sharing-service workflow passed at the original PR head. Python failed only its expired-register test (662 passed); RustSec failed on the two vulnerabilities above. Follow-up maintenance is tracked in [#122](https://github.com/PureSaber/vault-unified/issues/122).

For the Windows target, `cargo tree --offline --locked --target x86_64-pc-windows-msvc --invert cookie -e features` shows only cookie's default feature, without private/secure cookie support. [RUSTSEC-2026-0594](https://rustsec.org/advisories/RUSTSEC-2026-0594.html) requires Unix fork and private-cookie nonce reuse; its stated conditions exclude Windows. This is not the vault's encryption implementation.

`url 2.5.8` is present in the Windows target. [RUSTSEC-2026-0592](https://rustsec.org/advisories/RUSTSEC-2026-0592.html) aborts a process when untrusted nested `blob:` input reaches `Url::origin()` or `url::quirks::origin()`. Inspection found no call to these methods in the application, Tauri 2.12.3, wry 0.57.0 or reqwest 0.13.4 sources. The packaged UI uses local assets and WebView2; external sites open in the system browser. No trigger from account/CSV/draft content was established. This is a reachability assessment, not removal of the dependency finding: #122 still calls for a normal patched dependency update and indirect-path review. Audit commands and the risk register remain unchanged.

## Rollback

Revert the PR to restore the prior interface and editor. The metadata addition is optional and preserved by ordinary existing vault writers; it does not alter saved account fields. Before reverting, resume/save or explicitly discard unfinished edits using this version and retain an encrypted backup. Older clients have no recovery interface and their synchronization code does not know the draft namespace exclusion. Keep synchronization disabled on a rolled-back client until its retained checkpoints have been handled. Historical encrypted backups can still contain discarded checkpoints.
