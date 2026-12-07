# Cherrypick Massive

A Windows desktop app for mass cherry-picks. Pick N commits by ticket, author, text or date, apply them to one or several target branches in an isolated worktree, resolve conflicts in your IDE, and push a new branch ready for a pull request. Your working copy is never touched.

It also browses a branch's history, files and blame, and exports commit lists to XLSX, CSV, Markdown or TXT; teammates can mark an exported XLSX and the app reads their choices back.

Built with Tauri 2 (Rust) and React. It drives the `git` CLI you already have, with your credentials.

## Quick start

1. Install [Git for Windows](https://git-scm.com/download/win) and make sure `git` is on your `PATH`.
2. Build the installer (see [Development](#development)) and run `cherrypick-masive_<version>_x64-setup.exe`.
3. Open a local repository. The app fetches it and lists the history of `origin/develop` for today.
4. Select commits, press **Load N into Cherry-pick**, choose the target branch and press **Start cherry-pick**.

The app pushes the new branch when every commit is applied. You then open the pull request in your git host.

## What each tab does

| Tab | Shortcut | Use it to |
|-----|----------|-----------|
| History | Alt+1 | Filter a branch's commits (text, ticket, hash, author, dates, "missing from" a target), select them, view stat and diff, export the selection or the view, import teammates' choices from Excel. The **Hash** filter takes the start of one or more hashes (full or short, any case, separated by spaces, commas or semicolons); if a hash is not found between the chosen dates, the dates are cleared and the list reloads, with a short notice. |
| Cherry-pick | Alt+2 | Apply the selected commits to one or more targets, follow progress, resolve conflicts, see the summary. |
| Code | Alt+3 | Read a commit file by file: folder tree, side by side or unified diff, word-level changes, change navigator. |
| Branches | Alt+4 | Compare 2 to 4 branches side by side, each with its own filters and selection. |
| Files | Alt+5 | Browse any branch's folders and files without checkout, see who changed each line (blame on hover), file history, find in file. **Search** (Ctrl+Shift+F) looks for text in every file of the chosen branch (no checkout), with Match case (Aa), Whole word (ab), Regex (.*) and an optional "files to include" filter (e.g. `*.cs, src/**`); results are grouped by file and capped at 2,000 lines; click one (or Enter) to open the file at that line with the match highlighted. |
| Runs | Alt+6 | History of the finished cherry-picks of this tab's repository only: date, target, branch, result and the commits of each run. Clearing it removes only this repository's runs. |

Several repositories can be open at once, each in its own tab above the app tabs. Switch with a click or Ctrl+Tab / Ctrl+Shift+Tab; each tab keeps its filters, selection and views. The **+** button shows the recent repositories and "Browse folder…"; picking one that is already open just switches to its tab (Ctrl+O still opens the folder picker directly). Open tabs are reopened on the next start. There is still one cherry-pick at a time: the tab of its repo shows a dot, and the Cherry-pick tab of any other repo links to it.

Press **F1** in any tab to search a file by name or path, and **Ctrl+Shift+F** to search the code of the Files tab branch.

## How a cherry-pick runs

| Step | Behaviour |
|------|-----------|
| Order | Commits are applied oldest first, by author date. |
| Isolation | Each target runs in a temporary `git worktree`; your checkout and uncommitted work stay as they are. |
| Traceability | Always `git cherry-pick -x`, so each commit records its origin. |
| Merges | Merge commits are shown but cannot be selected. |
| Already there | Commits whose change exists in the target (patch-id or `-x` trailer) are flagged and can be removed in one click. Empty picks are skipped and reported. |
| Conflicts | The run pauses and lists the files. **View conflict** shows a file in the app, highlighted like the Code tab, in three views: **Conflicts** (target branch and commit side by side for each conflict block), **Compare** (the whole target file vs the whole commit file, diffchecker style: lines only on one side, changed words and a count of lines only in each, honoring the line-endings setting) and **Current file** (the worktree file with its markers). An **overview ruler** on the right of every view stands for the whole file, like VS Code: in Compare red marks lines only in the target, green lines only in the commit and yellow changed lines; in Conflicts and Current file orange marks the conflict blocks; thin ticks mark search matches. Hover a mark to see its lines, click the ruler to jump there or drag its box to scroll. Compare has change navigation (**Change 3 of 12**, F7 / Shift+F7 or Alt+Down / Alt+Up); the other views navigate conflict blocks the same way. **Ctrl+F** searches the current view (Enter/F3 next, Shift+Enter/Shift+F3 previous, Esc clears; the first 5,000 matches are highlighted, the counter shows them all) and the maximize button makes the viewer full screen (remembered). **Open file** opens it in your editor at the first conflict. **Resolve line endings** appears when a text file conflicts because the target and the commit use different line endings (CRLF vs LF): it converts base, target and commit to the target's line endings and merges again with `git merge-file`, so only real conflicts keep their markers. Resolve, then **Continue**, **Skip** or **Abort**. Continue stays disabled while conflict markers remain. |
| Several targets | Targets run one after another. A conflict pauses only its target; aborting one moves on to the next. |
| Result branch | Named from a template (`cherry-pick/{target}/{date}-{time}` by default). If the branch already exists, the app warns you and adds the commits on top, pushing without force. |
| Restart safety | The session and the queue are saved; closing the app mid-run resumes it on the next start. |

## Selecting commits

| Action | Result |
|--------|--------|
| Click | Shows the commit's detail. The selection does not change. |
| Ctrl+click or double click | Toggles one commit. |
| Shift+click | Selects the range from the last toggled commit. |
| Space / Ctrl+A / Esc | Toggle the active commit / select all / clear. |
| Row `<>` button or Enter | Opens the commit in the Code tab. |
| **Export txt** | Saves the selection as `<hash>  # subject (author)`, one per line. |
| **Add by hash** | Pastes hashes (a teammate's txt works as is; text after `#` is ignored). |
| **Import txt** | Adds the commits of a txt file; they merge with the list, which stays oldest first. |

## Export

The toolbar's **Export** menu offers each format (Excel `.xlsx`, CSV, Markdown, hash list `.txt`) twice: **Selected (N)** writes the commits selected in History, in the order of the list (selected commits outside the current list go last), and **All visible (M)** writes every commit the list shows. Selected is disabled while nothing is selected.

The XLSX and CSV exports end with two empty columns for teammates: **Incluir** and **Comentario**. In the XLSX, every Incluir cell has a **Si / No** dropdown; the header row is frozen and has filters. Markdown and TXT are unchanged.

## Teammates' choices

1. Export the candidates as XLSX (Selected or All visible) and send the file.
2. The teammate marks each commit in **Incluir** (the dropdown), or in a column of their own. Accepted yes: `si`, `sí`, `s`, `yes`, `y`, `x`, `ok`, `1`, `TRUE`, `verdadero`, `✓`, `✔`, `☑`, `✅`. Accepted no: `no`, `n`, `0`, `FALSE`, `falso`, `✗`, `✘`, `☐`, `❌`. Case, accents and spaces do not matter; an empty cell is no answer.
3. In History, **Import choices (Excel)** reads the file (`.xlsx` or `.csv`, first worksheet). The hash column is the `Hash` header or the column of hash-shaped values; the decision column is `Incluir`, or a column of yes/no values. When that is not clear, the app shows a preview and asks for both columns.
4. A summary shows the yes (checked), no, no-answer, unrecognized values (with row numbers) and hashes not found. Confirming checks every yes commit in History, on top of your own selection: nothing you checked is unchecked and commits marked no stay unchecked. Commits are found in every branch.
5. Each chosen commit shows a **chosen by \<file\>** badge (the tooltip lists what every file said). Import several files and a commit is checked when at least one says yes; when another file says no, the badge turns yellow and says **disagreement**. Chosen commits outside the current filters stay selected and a notice offers **Show them**, which fills the Hash filter with them. Clearing the selection clears the badges.
6. Add your own picks and use **Load into Cherry-pick** as usual.

Excel's floating form-control checkboxes (Developer tab) are not linked to any cell, so they cannot be read. Use the Incluir dropdown, Excel's cell checkboxes (Insert > Checkbox, which store TRUE/FALSE in the cell), or plain Si/No text.

## Settings

| Setting | Default | Notes |
|---------|---------|-------|
| Ticket pattern | `[A-Z]+-\d+` | Regex used to detect tickets in commit messages. |
| Branch name template | `cherry-pick/{target}/{date}-{time}` | Placeholders: `{target}`, `{date}` (YYYYMMDD), `{time}` (HHmm), `{ticket}`. |
| Explorer default branch | `origin/develop` | Branch the Files tab opens on; falls back to `origin/main`. |
| Editor command | `code` | Used to open conflicts and worktrees. **Open file** jumps to the conflict line in VS Code, Cursor, Windsurf, VSCodium, JetBrains IDEs, Sublime Text and Notepad++. |
| Ignore line endings (CRLF/LF) in diffs | On | Lines that differ only by a CR at the end are not shown as changed; files whose only change is line endings are marked "line endings only". Cherry-picks are not affected. |
| Language | Auto | English or Spanish. |
| Git user of this repository | Your current git user | Name and email saved with `git config --local`; they sign the commits the cherry-pick creates. Shows whether the current one comes from the repo, global or nowhere. |

Settings, the saved session, the run history (`history.json`) and temporary worktrees live in `%APPDATA%\com.internal.cherrypickmasive`.

## Development

Prerequisites: Windows 10/11, Node.js 22.18+ (the tests use its built-in TypeScript support), Rust stable (MSVC toolchain), Git.

```bash
npm install
npm run tauri dev      # run the app with hot reload
npm run tauri build    # installer in src-tauri/target/release/bundle/nsis/
```

Tests:

```bash
npm test                      # frontend logic (node --test)
npx tsc --noEmit              # type check
cd src-tauri && cargo test    # backend, against real temporary git repositories
```

| Folder | Contents |
|--------|----------|
| `src/` | React UI; pure, tested logic in `*.ts` next to its `*.test.ts`. |
| `src/components/` | Tabs and widgets. |
| `src-tauri/src/` | Git wrapper, cherry-pick engine, queue, history, explorer, export, settings. |
| `src-tauri/tests/` | Integration tests that build scratch repos with a local remote. |
| `odd/tasks/` | Feature specs and their implementation log. |
| `DESIGN.md`, `PRODUCT.md` | Design system and product context. |

## Not done yet

- Creating the pull request from the app (Azure DevOps through `az`).
- Auto-update and signed releases.
- Cleaning up worktrees left behind by an interrupted run.

The full list of proposed features is in [`odd/backlog.md`](odd/backlog.md).

Windows only for now.
