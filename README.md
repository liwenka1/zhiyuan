<div align="center">
  <img src="apps/desktop/resources/icon.png" alt="Zhiyuan logo" width="96" height="96">
  <h1>Zhiyuan</h1>
  <p>
    <strong>A local-first Markdown workspace</strong>
    <br>
    Write in Markdown, organize sources across libraries and review changes by collaboration task or Git commit.
  </p>
  <p>
    <a href="https://github.com/liwenka1/zhiyuan/releases">
      <img src="https://img.shields.io/github/v/release/liwenka1/zhiyuan?style=flat-square" alt="Release">
    </a>
    <a href="https://github.com/liwenka1/zhiyuan/blob/main/LICENSE">
      <img src="https://img.shields.io/github/license/liwenka1/zhiyuan?style=flat-square" alt="License">
    </a>
    <img src="https://img.shields.io/badge/-macOS-black?style=flat-square&logo=apple&logoColor=white" alt="macOS">
    <img src="https://img.shields.io/badge/-Windows-blue?style=flat-square&logo=windows&logoColor=white" alt="Windows">
    <img src="https://img.shields.io/badge/-Linux-333?style=flat-square&logo=linux&logoColor=white" alt="Linux">
  </p>
  <p>
    <a href="https://zhiyuan.liwenkai.fun/">Website</a> •
    <a href="https://github.com/liwenka1/zhiyuan/releases">Releases</a> •
    <a href="README_zh.md">中文说明</a>
  </p>
</div>

---

## Overview

**Zhiyuan** opens a folder of notes or a code repository. Read, write, search and preview files locally without a model account. Capture web pages and RSS articles as editable Markdown.

- **Files and libraries** share sources across libraries, search them together and follow citations back to the original. Notes and saved topics are ordinary Markdown files.
- **Collaboration history** lets you grant access per session, review results by task and compare file versions. External providers process the material you share with their agents.
- **Git** lets you restore one change or a whole file to the working tree. Staged changes and commit history stay intact.

## Website

- Landing page: [zhiyuan.liwenkai.fun](https://zhiyuan.liwenkai.fun/)
- Releases: [GitHub Releases](https://github.com/liwenka1/zhiyuan/releases)
- Repository: [liwenka1/zhiyuan](https://github.com/liwenka1/zhiyuan)

## Highlights

| Feature                            | Description                                                                               |
| :--------------------------------- | :---------------------------------------------------------------------------------------- |
| **RSS feeds and archiving**        | Pull reading sources into the local workspace for filtering, reading and long-term notes. |
| **Web page to Markdown**           | Capture article content and convert it into editable Markdown drafts.                     |
| **Workspace terminal**             | Open a terminal directly inside the current workspace while writing.                      |
| **Preview and presentation modes** | Switch between editing, preview, split view and presentation based on the task.           |
| **Multi-window workspaces**        | Open separate workspaces in different windows without losing a desktop-first workflow.    |
| **Multi-format export**            | Export to HTML, PDF and long images without rebuilding the document elsewhere.            |
| **GitHub publishing**              | Publish notes to GitHub Issues and handle local asset uploads in the same flow.           |
| **Attachments**                    | Drag attachments into notes as relative links. Search them even when the list hides them. |
| **Desktop-native interactions**    | Support drag-and-drop, opening Markdown from the OS and configurable shortcuts.           |

## Workspace files

Click a file to open it in Zhiyuan. The list initially shows Markdown notes in mixed workspaces and all supported files in folders without Markdown. Click the funnel next to Sort to choose one or more file types or specific extensions such as `.js` and `.ts`. Switching between types and extensions replaces the previous selection. Either works with the Modified and Pinned only filters. Choose Clear filters to show all files in the current scope.

Each workspace remembers its own filters and sort order. Search still finds hidden files by name, path and editable text.

| Mode              | Files                                                                            | What you can do                                                                                                          |
| ----------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Edit and preview  | `.md`, `.markdown`                                                               | Use the same Markdown editor, split view, export and publishing tools.                                                   |
| Edit and preview  | CSV, TSV, HTML, HTM and MDX                                                      | CSV and TSV open as tables. HTML, HTM and MDX offer static previews with scripts and external resources disabled.        |
| Edit directly     | TXT, LOG, JSON, YAML, XML, JS, TS and other text, configuration and source files | Find, replace and edit text directly. TXT and LOG wrap long lines. Supported languages include highlighting and folding. |
| Read-only preview | PDF, Word, Excel, PowerPoint, OpenDocument, RTF, EPUB, images, audio and video   | Page through and zoom PDFs or switch worksheets. Complex and legacy Office documents may use a simplified layout.        |
| Choose an app     | Archives and unreadable files                                                    | The page explains the limitation. Use the button to choose a local application.                                          |

Document parsing runs locally. The additional text and source formats support UTF-8 files up to 8 MiB. PDF, Office and e-book previews accept files up to 64 MiB. Large tables may show a subset of the data without changing the original file.

When a filter leaves the list empty, the hidden count and **Show all files** let you reset it. Opening a filtered file from search, a library, collaboration history or Git reveals it temporarily without changing your preferences.

## Workflow

Zhiyuan is designed around a simple content loop:

1. **Collect**: subscribe to RSS or capture a web page into Markdown
2. **Write & run**: edit, preview, present and use a terminal in the same workspace
3. **Ship**: export to PDF, HTML or long image, or publish to GitHub

## Knowledge and project collaboration

Right-click a file to add it to a library. Reuse sources across libraries, search them together, or select sources in one library and ask an external agent to organize them. Check the citations and draft before saving a topic in `Wiki/`. Use the library checks to repair moved sources or update topics.

Project collaboration also works in code repositories without Markdown. A verified turn with file changes can link several commits to one task. Conversation archiving is optional and local to this machine. Continuing from a conversation leaves project files unchanged.

## Markdown collaboration

Choose **Settings → AI collaboration → Connect Codex** in the desktop app. Zhiyuan installs its bundled skill and registers the local MCP server. You can also ask Codex to request access from Zhiyuan. Approve each session separately in the history view, including optional live editor context, reference documents and past changes. Open **Markdown collaboration** from a folder or the **More** menu, review the shared notes and paste the copied task into a new Codex conversation. Use the history icon next to Settings to review replies, compare changes and restore earlier content. Agents can create new notes or copies directly. Drafts and edits to existing notes require approval. The hidden `.zhiyuan/` directory contains task history and snapshots. Check its contents before sharing a workspace. See the [setup and review guide in Chinese](docs/markdown-collaboration.md).

## Git

Open a repository root as your workspace and click the branch icon next to Settings. For a new folder, choose **Initialize repository** to start tracking files. This uses Git installed on your computer. Select **Uncommitted changes** to compare and stage files, unstage them, or commit the staged changes locally. Select a commit and a file to compare its contents before and after that commit.

Click **Push** next to the branch name to review the destination and confirm the push. To publish a branch for the first time, click **Publish branch** and select a configured remote. Zhiyuan uses your existing Git credentials. It only pushes the current branch after confirmation and never force pushes or includes uncommitted changes.

Click **Pull** to fetch the current branch’s upstream commits. Take care of local edits, staged changes and untracked files first. A fast-forward updates files and open editors. If both branches have new commits, review a merge preview. Canceling the preview leaves the working tree and index untouched.

The file list marks additions with `A`, modifications with `M` and conflicts with `!`. Open a conflicted file and click **Resolve conflicts** to compare each block in the Git pane. Choose either side, keep both or type a resolution. A check mark indicates a resolved draft. Once all files are ready, click **Apply and stage**, review the diff and click **Commit merge**. Push separately when ready.

Zhiyuan saves preview choices locally and checks the branch and files again when you reopen the workspace. For an existing terminal merge, resolve ordinary text conflicts and save and stage each file individually. Use the terminal for binary, structural or oversized conflicts.

Check the counts below the branch name to see how far ahead or behind it is. Cloud icons in the history show which commits have been pushed. When `git push` or `git fetch` in a terminal or another client updates a local remote-tracking branch, Zhiyuan updates the view automatically without contacting the remote.

Zhiyuan automatically excludes `.zhiyuan/` from local Git repositories opened at the workspace root. Once the directory exists, Zhiyuan adds `/.zhiyuan/` to `.git/info/exclude` if needed, including when Git is initialized later. Shared `.gitignore` files, tracked files and history remain untouched. You can turn this off in **Settings → AI collaboration → Automatically ignore the collaboration folder**. Existing rules stay in place. Force-adding files or copying or syncing the folder can still include private data.

## Screenshots

### Dark Theme

<img src="apps/landing/public/screenshot-dark.png" alt="Zhiyuan dark theme screenshot">

### Light Theme

<img src="apps/landing/public/screenshot-light.png" alt="Zhiyuan light theme screenshot">

## Download

Download the latest build from [GitHub Releases](https://github.com/liwenka1/zhiyuan/releases).

| Platform    | Package              |
| :---------- | :------------------- |
| **macOS**   | `.dmg`               |
| **Windows** | `.exe`               |
| **Linux**   | `.AppImage` / `.deb` |

### macOS note

Because the app is currently unsigned, macOS may show a damaged-app warning on first launch.

```bash
xattr -cr /Applications/纸鸢.app
```

Run the command above once, then open the app again.

## Local Development

### Requirements

- Node.js 20.19+ (20.x) or 22.12+
- pnpm >= 9

### Install dependencies

```bash
pnpm install
```

### Start development

```bash
# Desktop app
pnpm dev:desktop

# Landing page
pnpm dev:landing
```

### Build

```bash
# Desktop app for current platform
pnpm build:desktop

# Desktop app for a specific platform
pnpm build:desktop:win
pnpm build:desktop:mac
pnpm build:desktop:linux

# Landing page
pnpm build:landing
```

### Useful checks

```bash
pnpm lint
pnpm typecheck
pnpm format:check
```

## License

[MIT](LICENSE)
