# Git Recovery Map for LNHS Attendance Monitoring System

Use this guide when code is deleted, changed incorrectly, or accidentally lost. The safest rule is:

> Do not delete or reset the working folder. First save or identify the recovery commit.

Repository branch:

- Branch: `main`
- Remote: `origin`
- GitHub: `https://github.com/anonymousjace11-byte/LNHS-Attendance-Monitoring-System.git`

---

## Complete Recovery Runbook: First Step to Finish

Follow these steps unless the situation specifically requires a smaller file-only recovery.

### Step 1: Stop and preserve the current state

Do not run `git reset --hard`, `git clean`, or `git push --force` yet.

```powershell
git status
git branch --show-current
git log -10 --oneline --decorate
```

Record the branch and any modified or deleted files shown by `git status`.

### Step 2: Create a backup branch and backup commit

```powershell
git switch -c recovery-backup-<date>
git add -A
git commit -m "Backup before code recovery"
git switch main
```

For PowerShell, replace `<date>` with a simple value such as `1125`:

```powershell
git switch -c recovery-backup-1125
git add -A
git commit -m "Backup before code recovery"
git switch main
```

If the worktree has no changes, `git add -A` and `git commit` may return no work to commit. Continue without creating an empty commit.

### Step 3: Fetch GitHub history and locate the desired commit

```powershell
git fetch origin
git log --oneline --decorate --graph --all -30
git reflog --date=local
```

Use `git log` to find the intended commit, or `git reflog` to find a deleted local commit.

### Step 4: Recover the smallest possible scope

#### Recover one deleted or damaged file

```powershell
git restore -- path/to/file
```

#### Recover one file from an older commit

```powershell
git log --oneline -- path/to/file
git restore --source=<commit-hash> -- path/to/file
```

#### Recover a lost commit as a separate branch

```powershell
git switch -c recovery-<commit-hash> <commit-hash>
```

#### Undo one already-pushed commit

```powershell
git revert <commit-hash>
git push origin main
```

### Step 5: Pull the latest GitHub code safely

```powershell
git fetch origin
git switch main
git pull --ff-only origin main
```

If `git pull` stops because local changes conflict, stash or commit those changes first:

```powershell
git stash push -u -m "Before finishing recovery"
git pull --ff-only origin main
git stash pop
```

Resolve any conflict, then continue.

### Step 6: Recover or reapply only the forgotten code

Review the change:

```powershell
git diff
git diff --cached
git status
```

Stage and commit only relevant files:

```powershell
git add -- path/to/file
git diff --cached --stat
git commit -m "Restore missing feature or fix"
```

### Step 7: Validate locally

```powershell
npm run build
node --check server/index.js
git status
git diff --stat
```

The recovery is not complete until the build passes and only intended files remain changed.

### Step 8: Push the recovered result

```powershell
git push origin main
```

Confirm the remote head:

```powershell
git rev-parse --short HEAD
git ls-remote origin refs/heads/main
```

Both hashes should match.

### Step 9: Verify deployment

For the frontend:

```powershell
Invoke-WebRequest -Uri "https://lnhs-attendance-monitoring-system.vercel.app" -UseBasicParsing -TimeoutSec 30 |
    Select-Object StatusCode, StatusDescription
```

For the API:

```powershell
Invoke-RestMethod -Uri "https://lnhs-attendance-monitoring-system.onrender.com/health/live" -TimeoutSec 30
Invoke-RestMethod -Uri "https://lnhs-attendance-monitoring-system.onrender.com/health/ready" -TimeoutSec 30
```

Both health requests should return `success: true`.

### Step 10: Keep the recovery result safe

```powershell
git log -10 --oneline --decorate
git status
git push origin main
```

After the final verification:

- Keep the backup/recovery branch until the recovered result is confirmed.
- Delete temporary branches only after testing.
- Do not delete VS Code or Git history while work is unverified.

---

## 1. Quick Recovery Map

| Situation | Recommended action | Command |
|---|---|---|
| You forgot what changed | Inspect modified files | `git status` |
| You deleted a file and want the committed version | Restore it | `git restore -- path/to/file` |
| You changed a file but want the last commit version | Discard only that file | `git restore -- path/to/file` |
| You need an older version of one file | Read commit history, then restore that revision | `git log --oneline -- path/to/file` |
| You want to save unfinished work before switching commits | Create a backup branch or stash | `git switch -c backup-before-recovery` |
| You removed a commit accidentally | Find it in reflog | `git reflog --date=local` |
| GitHub has older or newer commits | Fetch and inspect remote | `git fetch origin` |
| You want to download the latest GitHub code | Pull safely | `git pull --ff-only origin main` |
| You committed, but want to undo the commit without losing files | Soft reset | `git reset --soft HEAD~1` |
| You committed and want to undo the commit and file changes | Safer revert | `git revert HEAD` |
| The app stops working after pulling | Compare HEAD and return to known commit | `git log --oneline --decorate` |

---

## 2. Check the Current Situation

Before doing any recovery:

```powershell
git status
git branch --show-current
git log -10 --oneline --decorate
git remote -v
```

Meaning:

- `git status` shows changed, deleted, and untracked files.
- `git branch --show-current` confirms the active branch.
- `git log` shows recent commits.
- `git remote -v` confirms GitHub is configured.

Do not run destructive commands until the output is reviewed.

---

## 3. Pull the Latest Code

### Safe pull

```powershell
git pull --ff-only origin main
```

`--ff-only` avoids merge commits and stops instead of risking an automatic merge.

### Pull after saving local work

```powershell
git status
git add -- <specific-files>
git commit -m "Save current work"
git pull --ff-only origin main
```

Only stage the files that belong to the current change.

### Pull without committing unfinished work

```powershell
git stash push -m "Before pulling latest main"
git pull --ff-only origin main
git stash pop
```

If `stash pop` reports a conflict, do not discard either version. Resolve the conflict in the affected files, then continue.

---

## 4. Restore a Deleted or Changed File

### Restore one file to the latest committed version

```powershell
git restore -- src/pages/Scanner.jsx
```

For a file that was deleted:

```powershell
git restore -- "server/index.js"
```

### Restore multiple files

```powershell
git restore -- src/pages/Scanner.jsx src/pages/Attendance.jsx
```

### Restore a file from a specific commit

First find the commit:

```powershell
git log --oneline -- path/to/file
```

Then:

```powershell
git restore --source=<commit-hash> -- path/to/file
```

Example:

```powershell
git restore --source=074b1fe -- src/components/StudentIdCard.jsx
```

This replaces that file with the version from the specified commit while leaving the rest of the repository unchanged.

---

## 5. View an Older Version Without Changing Files

```powershell
git show <commit-hash>:src/pages/Attendance.jsx
```

Or open the commit in Git history:

```powershell
git show --stat --oneline <commit-hash>
git show <commit-hash>
```

Use `git show` to inspect before restoring anything.

---

## 6. Find Lost or Deleted Commits

The `reflog` records movements of the local branch and is the best recovery source after a reset or deleted commit.

```powershell
git reflog --date=local
```

Example output:

```text
074b1fe HEAD@{0}: commit: Move emergency contact to student ID back
4569af6 HEAD@{1}: commit: Fix student ID export filenames
```

To inspect a lost commit:

```powershell
git show --stat --oneline <commit-hash>
```

To return a branch to a lost commit:

```powershell
git switch -c recovery-from-lost-commit
git reset --hard <commit-hash>
```

Use `--hard` only after all important local work is backed up.

A safer alternative is to create a recovery branch before moving:

```powershell
git switch -c recovery-<commit-hash> <commit-hash>
```

Example:

```powershell
git switch -c recovery-074b1fe 074b1fe
```

---

## 7. Undo a Commit That Is Not Pushed

### Undo commit but keep file changes for editing

```powershell
git reset --soft HEAD~1
```

The files remain changed and appear in `git status`.

### Undo commit and keep files in uncommitted state

```powershell
git reset HEAD~1
```

### Undo commit and completely remove its file changes

```powershell
git reset --hard HEAD~1
```

This is destructive. It removes uncommitted changes and the last commit from the local branch.

---

## 8. Undo a Pushed Commit Safely

Do not rewrite shared history unless no other person depends on it.

### Revert the latest pushed commit

```powershell
git revert HEAD
git push origin main
```

This creates a new commit that reverses the previous commit.

### Revert a specific commit

```powershell
git revert <commit-hash>
git push origin main
```

This is the recommended method for already-pushed changes.

---

## 9. Restore a Whole Project Folder State

Before resetting the whole project:

```powershell
git switch -c backup-before-reset
git add -- <all-files-you-want-to-save>
git commit -m "Backup before project reset"
git switch main
```

Or stash everything:

```powershell
git stash push -u -m "Full project backup"
```

Then compare the remote:

```powershell
git fetch origin
git log --oneline --decorate --graph --all -20
```

To move `main` exactly to the same commit as GitHub:

```powershell
git fetch origin
git switch main
git reset --hard origin/main
```

This removes local committed and uncommitted differences. Use only after creating a backup.

---

## 10. Recover Deleted Untracked Files

Git cannot recover untracked files that were never committed, but VS Code may keep Local History.

1. Open VS Code.
2. Press `Ctrl+Shift+P`.
3. Search for `Local History: Find Entry to Restore` or open the file’s Timeline panel.
4. Restore the required version.

Git recovery works only for committed or staged files.

---

## 11. Compare a File Between Two Commits

```powershell
git diff <older-commit> <newer-commit> -- path/to/file
```

Compare worktree with the latest commit:

```powershell
git diff -- path/to/file
```

Compare staged work:

```powershell
git diff --cached -- path/to/file
```

---

## 12. Save and Pull a Forgot-to-Add Change

If a change was forgotten before a commit:

```powershell
git status
git diff --stat
git add -- path/to/file
git diff --cached --stat
git commit -m "Add missing change"
git push origin main
```

If the change is small and the previous commit should include it, use a new commit unless the commit has not been pushed:

```powershell
git add -- path/to/file
git commit --amend --no-edit
git push --force-with-lease origin main
```

Use `--force-with-lease` only for an unshared commit and never on `main` if other people rely on it.

---

## 13. Recommended Recovery Workflow

### Before recovery

```powershell
git status
git switch -c backup-before-recovery
git add -A
git commit -m "Backup before recovery"
git switch main
```

### Inspect history

```powershell
git fetch origin
git log --oneline --decorate --graph --all -20
```

### Choose the smallest recovery

- Restore one file: `git restore -- path/to/file`
- Restore a file from commit: `git restore --source=<hash> -- path/to/file`
- Undo one commit: `git revert <hash>`
- Recover a lost branch: `git reflog`, then create a recovery branch
- Match GitHub exactly: create a backup, fetch, then reset to `origin/main`

---

## 14. Known Project Commits for Reference

Recent commits may include:

```text
074b1fe Move emergency contact to student ID back
2c24079 Neaten student ID front layout
4c1d9c9 Add emergency contact to student ID front
4569af6 Fix student ID export filenames
1334d0a Match attendance CSV to selected ordering
```

Find the current commit:

```powershell
git log -10 --oneline --decorate
```

---

## 15. Important Rules

- Never run `git reset --hard` without a backup.
- Never run `git push --force` on shared `main`.
- Prefer `git revert` for pushed commits.
- Prefer `git restore` for a deleted or damaged file.
- Prefer `git switch -c` for experiments or recovery branches.
- Commit only relevant files; do not stage unrelated work.
- After recovery, run:

```powershell
npm run build
node --check server/index.js
git status
```

- For deployment, push only after verification:

```powershell
git push origin main
```
