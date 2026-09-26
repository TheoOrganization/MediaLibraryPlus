# Guards log

Append-only history of `npm run drill:abi` runs — the behavioral proof of the
hook-asymmetry contract (docs/testing.md, rule 3). Local prose runs append here
automatically; scheduled CI runs append a one-line summary per OS from Actions
(the full per-leg tables live in the run summary and the 30-day artifacts), so
runner checkouts stay clean. Commit the file after each local drill.

## 2026-09-26T04:49:27.968Z — contract holds (10/10 legs)

- node v26.8.1 · better-sqlite3 12.11.1 · electron 41.1.1 · commit 1b86b34 · win32 · 7s

| # | Leg | Result | Kind | Detail |
|---|---|---|---|---|
| 1 | 1. rebuild:node (baseline) | ✅ | contract | rebuild-node ok |
| 2 | 2. pretest gate green on Node-ABI baseline | ✅ | contract | abi-check ok |
| 3 | 3. flip to Electron-ABI (postinstall state) | ✅ | contract | rebuild-electron ok |
| 4 | 4. npm test aborts on wrong-ABI binding | ✅ | contract | exit 1 with verbatim mismatch, vitest never started |
| 5 | 5. gate leaves the binding untouched (pure gate) | ✅ | contract | mtime 1781544280000 → 1781544280000 |
| 6 | 6. pretest:e2e self-heals the identical state | ✅ | contract | rebuilt for electron + gate green under electron-as-node |
| 7 | 7. verify:abi:electron proves the healed state directly | ✅ | contract | gate green |
| 8 | 8. diagnose --fix heals case 1 back to Node-ABI | ✅ | contract | exit 0, FIX OK, binding rewritten, node gate green |
| 9 | R1. restore: rebuild:node | ✅ | restore | rebuild-node ok |
| 10 | R2. restore: gate green (UNIT-READY) | ✅ | restore | abi-check ok |
- 2026-09-26T07:18:12.129Z · ci · macos-latest · contract holds (10/10 legs) · run https://github.com/Creative-hub554/medialibrary-plus/actions/runs/36226288058 · drill@d1a1882
- 2026-09-26T07:18:12.346Z · ci · ubuntu-latest · contract holds (10/10 legs) · run https://github.com/Creative-hub554/medialibrary-plus/actions/runs/36226288058 · drill@d1a1882
- 2026-09-26T07:18:12.346Z · ci · windows-latest · contract holds (10/10 legs) · run https://github.com/Creative-hub554/medialibrary-plus/actions/runs/36226288058 · drill@d1a1882
- 2026-09-26T07:30:21.761Z · ci · macos-latest · contract holds (10/10 legs) · run https://github.com/Creative-hub554/medialibrary-plus/actions/runs/36226883408 · drill@0eb031e
- 2026-09-26T07:30:21.764Z · ci · ubuntu-latest · contract holds (10/10 legs) · run https://github.com/Creative-hub554/medialibrary-plus/actions/runs/36226883408 · drill@0eb031e
- 2026-09-26T07:30:21.764Z · ci · windows-latest · contract holds (10/10 legs) · run https://github.com/Creative-hub554/medialibrary-plus/actions/runs/36226883408 · drill@0eb031e

## 2026-09-26T11:29:41.148Z — contract holds (10/10 legs)

- node v26.8.1 · better-sqlite3 12.11.1 · electron 41.1.1 · commit b7bd582 · win32 · 11s

| # | Leg | Result | Kind | Detail |
|---|---|---|---|---|
| 1 | 1. rebuild:node (baseline) | ✅ | contract | rebuild-node ok |
| 2 | 2. pretest gate green on Node-ABI baseline | ✅ | contract | abi-check ok |
| 3 | 3. flip to Electron-ABI (postinstall state) | ✅ | contract | rebuild-electron ok |
| 4 | 4. npm test aborts on wrong-ABI binding | ✅ | contract | exit 1 with verbatim mismatch, vitest never started |
| 5 | 5. gate leaves the binding untouched (pure gate) | ✅ | contract | mtime 1781544280000 → 1781544280000 |
| 6 | 6. pretest:e2e self-heals the identical state | ✅ | contract | rebuilt for electron + gate green under electron-as-node |
| 7 | 7. verify:abi:electron proves the healed state directly | ✅ | contract | gate green |
| 8 | 8. diagnose --fix heals case 1 back to Node-ABI | ✅ | contract | exit 0, FIX OK, binding rewritten, node gate green |
| 9 | R1. restore: rebuild:node | ✅ | restore | rebuild-node ok |
| 10 | R2. restore: gate green (UNIT-READY) | ✅ | restore | abi-check ok |

## 2026-09-26T18:53:35.944Z — contract holds (10/10 legs)

- node v26.8.1 · better-sqlite3 12.11.1 · electron 41.1.1 · commit 2742f1e · win32 · 11s

| # | Leg | Result | Kind | Detail |
|---|---|---|---|---|
| 1 | 1. rebuild:node (baseline) | ✅ | contract | rebuild-node ok |
| 2 | 2. pretest gate green on Node-ABI baseline | ✅ | contract | abi-check ok |
| 3 | 3. flip to Electron-ABI (postinstall state) | ✅ | contract | rebuild-electron ok |
| 4 | 4. npm test aborts on wrong-ABI binding | ✅ | contract | exit 1 with verbatim mismatch, vitest never started |
| 5 | 5. gate leaves the binding untouched (pure gate) | ✅ | contract | mtime 1781544280000 → 1781544280000 |
| 6 | 6. pretest:e2e self-heals the identical state | ✅ | contract | rebuilt for electron + gate green under electron-as-node |
| 7 | 7. verify:abi:electron proves the healed state directly | ✅ | contract | gate green |
| 8 | 8. diagnose --fix heals case 1 back to Node-ABI | ✅ | contract | exit 0, FIX OK, binding rewritten, node gate green |
| 9 | R1. restore: rebuild:node | ✅ | restore | rebuild-node ok |
| 10 | R2. restore: gate green (UNIT-READY) | ✅ | restore | abi-check ok |
