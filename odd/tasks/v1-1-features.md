# v1.1 features: repo tabs, cherry-pick history, conflict viewer, line endings
Objective: five user-requested improvements for 1.1.0 on top of v1.0.0.
Branch: feat/v1.1-improvements (from main e557a1f) · Runners: `cargo test` (src-tauri), `npm test` + `npx tsc --noEmit`.

## Specs
- S1 "PODER ELEGIR DISTINTOS PROYECTOS SIN TENER QUE CERRAR O ABRIR UNO" — decision "Pestañas de repos arriba (Recommended)": each opened repo is a tab at the top, like a browser; one click switches and each tab keeps its own filters/state.
- S1b "cuando habro otro tab con el mas me debe mostrar si quiero habrir repos recientes obivamente si elige el repo que en un tab se esta usando solo lo redirige al existente": the "+" button opens a menu with the recent repos (and a way to browse for a folder); picking a repo that is already open in a tab just activates that tab.
- S2 Assumption (S1): there is still one active cherry-pick session/queue for the whole app. It stays visible and tagged with its repo while the user switches tabs; starting another run in a different repo is blocked as today. Open tabs are remembered across restarts; a tab can be closed.
- S3 "LISTA DE CHERRYPICKS masivos HECHOS" — decision "Tab nuevo 'Historial' (Recommended)": a list with date, target(s), created branch, result and commits (applied/empty/skipped). Changed by L10: "las ejecuciones como has puesto te debe listar las ejecuciones del repo no de todos" — the tab lists only the runs of the repo of its tab; no all-repos view.
- S4 Assumption (S3): a record is written when a session or queue finishes (pushed, nothing to push, push failed, aborted) before its file is deleted; history is stored in the app data folder and survives restarts.
- S5 "PODER VER EL ESTADO ACTUAL DEL ARCHIVO SI HAY CONFLICTOS, es decir que haya un botón donde me muestre como esta la el archivo en tre la rama anterior y la nueva y mostrar donde es elconflcito" — decision "Visor en la app + abrir en editor (Recommended)": a "View conflict" button shows the full file in the app with each conflict block marked, target vs commit side by side.
- S6 "cuando esta en modo cherypick y sale conflicto que haya un botón donde me lleve al archivo completo" — same decision: an "Open file" button opens that file in the user's IDE at the line of the first conflict.
- S7 "otro error es que los archivos aparece todo modificado cuando en realidad es 1 linea o 2 estos es mas por clrf rfc que sepa ayúdame con esto" — decision "Ignorar en los diffs y avisar (Recommended)": every diff ignores CR at end of line by default, with an option to turn it off; a file whose only change is line endings is marked "line endings only". The cherry-pick itself is not changed.

## Tasks
- [x] T1 S7 line endings: --ignore-cr-at-eol in diffs + setting (default on) + "line endings only" mark · inline · 123be4b (RED compile failure, GREEN cargo 81/81, npm 41/41, tsc + vite build clean)
- [x] T2 S5-S6 conflict viewer + open file at line · inline · 6e0ec16 (RED unresolved imports + missing conflictModel, GREEN cargo all pass, npm 44/44, tsc + vite build clean)
- [x] T3 S3-S4 run history store + Runs tab (Alt+6) · gentle-ai-worker (context backstop) · d9198d5 (RED unresolved import + missing module; GREEN cargo 97 pass, npm 49/49, tsc + vite build clean, re-run by parent)
- [x] T4 S1-S2 repo tabs · gentle-ai-worker · 5e9c326 (RED missing module + settings compile errors; GREEN cargo 98, npm 57/57, tsc + vite build clean, re-run by parent)
- [x] T5 docs (README, PRODUCT) and version 1.1.0 (package.json, package-lock, tauri.conf.json, Cargo.toml/lock) · inline · see last commit

- [x] T6 S1b "+" menu with recent repos · T7 S3 Runs tab only for its repo · gentle-ai-worker · commit

## Log
- L1 2026-10-28 user request (verbatim): "FEATURES PARA CHERRYPICK MASIVE
1. PODER ELEGIR DISTINTOS PROYECTOS SIN TENER QUE CERRAR O ABRIR UNO
2. LISTA DE CHERRYPICKS masivos HECHOS
3. PODER VER EL ESTADO ACTUAL DEL ARCHIVO SI HAY CONFLICTOS, es decir que haya un botón donde me muestre como esta la el archivo en tre la rama anterior y la nueva y mostrar donde es elconflcito
4. otro error es que los archivos aparece todo modificado cuando en realidad es 1 linea o 2 estos es mas por clrf rfc que sepa ayúdame con esto
5. cuando esta en modo cherypick y sale conflicto que haya un botón donde me lleve al archivo completo". Bugs: "como bugs no he visto casi nada".
- L2 User decisions: (1) "Pestañas de repos arriba (Recommended)"; (2) "Tab nuevo 'Historial' (Recommended)"; (3+5) "Visor en la app + abrir en editor (Recommended)"; (4) "Ignorar en los diffs y avisar (Recommended)".
- L3 Exploration evidence: no diff passes --ignore-cr-at-eol (history.rs:43,148-191); only -w from an unsaved Code-tab checkbox; conflicts keep paths only (cherry_pick.rs:41); no stage read command; editor.rs:52-66 has no line support; dismiss/abort delete session.json/queue.json (no history); session/queue are global in app data (lib.rs:327-334); open repo only in App state (App.tsx:79).
- L4 T1 evidence: git 2.52 with --ignore-cr-at-eol drops EOL-only files from numstat/name-status/patch entirely, so EOL-only is detected as "has line counts without the flag, missing with it" (counts 0/0, eolOnly). New tests: viewer_test ignoring_cr_at_eol_* (3), settings default. UI (badge, Settings checkbox, note) compiled but not driven end to end.
- L5 Slice boundary: T1 = slice 1 (123be4b, ~415 lines). Each following task is its own slice/commit.
- L6 T2 evidence: conflict_file reads target side from pick_base (HEAD before the pick), incoming from the picked commit, working from the worktree; rejects paths not in the session's conflicted list. open_conflict uses editor::goto_args per editor family. UI (ConflictViewer dialog, buttons per file) compiled but not driven end to end. Context backstop reached after T2: T3/T4 go to workers.
- L7 T3 evidence: record written at terminal states in cherry_pick.rs (finish nothing-applied, push, abort) keyed by run_id set at start; append replaces same id (retry push / abort after failed push update one record); dismiss and queue advance write nothing; history write failure only adds a session warning; cap 200. Tab named Runs/Ejecuciones because History is the commit history tab. Not verified end to end: UI expand, copy, confirm, reload. Known gap: a queue target whose session never started writes no record.
- L8 T4 independent verify (risk item 6): S1 pass, S2 pass, behavior preserved, persistence pass; defect: shell Ctrl+Tab/Ctrl+O ignored open native modals (conflict viewer) and the unreadable-session notice only showed with no tabs. Fixed in 6db6fba with the suggested set_open_repos test (11/11). Advisory left open: open_repo and set_open_repos both read-modify-write settings.json; a tiny race window if both run at once.
- L9 T5: README (Runs tab, repo tabs, conflict buttons, editor goto list, line-endings setting, history.json) and PRODUCT capabilities updated; version 1.1.0 in 5 files; cargo build --locked OK. Not tagged, not pushed, no release: user decision.
- L10 2026-10-28 user corrections (verbatim): "1. cuando habro otro tab con el mas me debe mostrar si quiero habrir repos recientes obivamente si elige el repo que en un tab se esta usando solo lo redirige al existente, 2 las ejecuciones como has puesto te debe listar las ejecuciones del repo no de todos". Reopened as T6 (S1b) and T7 (S3).
- L11 T6/T7 evidence (gentle-ai-worker, re-run by parent): RED moveCursor/runsOfRepo missing; GREEN npm 59/59, tsc + vite build clean. Per-repo clear uses remove_run per record (backend clear_runs left unused by the UI). Not driven end to end: menu keyboard/mouse, per-repo clear.
