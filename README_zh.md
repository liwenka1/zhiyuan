<div align="center">
  <img src="apps/desktop/resources/icon.png" alt="纸鸢 Logo" width="96" height="96">
  <h1>纸鸢</h1>
  <p>
    <strong>本地优先的 Markdown 工作台</strong>
    <br>
    在本地写 Markdown、整理多库资料，按协作任务或 Git 提交回看每一次改动。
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
    <a href="https://zhiyuan.liwenkai.fun/">官网</a> •
    <a href="https://github.com/liwenka1/zhiyuan/releases">Releases</a> •
    <a href="README.md">English</a>
  </p>
</div>

---

## 简介

**纸鸢** 直接打开本地文件夹。可以写笔记、预览资料、从网页和 RSS 采集内容，或打开一个代码仓库。日常读写和检索无需模型账号。

- **文件和知识库**　笔记与保存的主题都是普通 Markdown 文件。同一份资料能被多个库引用，可以跨库检索，回到原文核对。
- **协作历史**　按会话授权外部 Agent，按任务检查交付、文件差异和恢复记录。交给外部模型的资料由相应服务处理。
- **Git**　对照未提交的更改和历史版本，逐处或整篇恢复文件。恢复结果留在工作区，保留暂存区和提交历史。

## 官网与链接

- 官网：[zhiyuan.liwenkai.fun](https://zhiyuan.liwenkai.fun/)
- 下载：[GitHub Releases](https://github.com/liwenka1/zhiyuan/releases)
- 仓库：[liwenka1/zhiyuan](https://github.com/liwenka1/zhiyuan)

## 核心能力

| 功能                | 说明                                                     |
| :------------------ | :------------------------------------------------------- |
| **RSS 订阅与归档**  | 把持续阅读的信息源拉回本地工作区，便于筛选、阅读和沉淀。 |
| **网页转 Markdown** | 抓取正文并转换成可继续编辑的 Markdown 草稿。             |
| **工作区终端**      | 在当前工作区里直接打开终端，边写边处理命令行任务。       |
| **预览与演示模式**  | 在编辑、预览、分栏和演示之间切换，覆盖不同使用场景。     |
| **多窗口工作区**    | 在不同窗口中打开不同工作区，保持桌面式组织方式。         |
| **多格式导出**      | 支持导出 HTML、PDF 和长图。                              |
| **GitHub 发布**     | 可把笔记发布到 GitHub Issue，并处理本地资源上传。        |
| **附件管理**        | 拖入附件或目录，支持相对引用。列表隐藏附件后仍可搜索。   |
| **桌面原生交互**    | 支持拖拽、从系统直接打开 Markdown、可配置快捷键等能力。  |

## 工作区文件

点击文件会在纸鸢中打开。首次打开含 Markdown 的工作区时，列表默认只显示笔记。没有 Markdown 时会列出所有支持的文件。点击排序旁的漏斗，可多选文件类型，或在「按扩展名」里精确选择 `.js`、`.ts` 等后缀。两种选择方式会相互替换，都能叠加修改时间和「仅看置顶」。点击「清除筛选」可显示当前范围内的全部文件。

每个工作区会单独记住筛选和排序。顶部搜索框仍能按文件名、路径或可编辑文本的正文查找被列表隐藏的文件。

| 打开方式     | 文件                                                                | 操作                                                                                             |
| ------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 编辑与预览   | `.md`、`.markdown`                                                  | 使用同一个 Markdown 编辑器，支持分栏、导出和发布。                                               |
| 编辑与预览   | CSV、TSV、HTML、HTM、MDX                                            | CSV 和 TSV 默认显示表格。HTML、HTM 和 MDX 可以切换到静态预览，不执行脚本或加载外部资源。         |
| 直接编辑     | TXT、LOG、JSON、YAML、XML、JS、TS 等文本、配置和代码文件            | 打开后即可查找、替换和编辑。TXT 和 LOG 自动换行。支持的编程语言提供语法高亮和代码折叠。          |
| 只读预览     | PDF、Word、Excel、PowerPoint、OpenDocument、RTF、EPUB、图片、音视频 | PDF 支持翻页和缩放，工作簿可切换工作表。复杂文档与旧版 Office 文件以可读内容为主，版式可能不同。 |
| 选择应用打开 | 压缩包或无法安全读取的文件                                          | 页面说明原因，点击“选择应用打开…”后自行选择本机应用。                                            |

文档在本机解析。新增的文本和代码编辑支持 8 MiB 以内的 UTF-8 文件，PDF、Office 和电子书单文件预览上限为 64 MiB。大型表格只预览部分数据，原文件内容保持不变。

筛选后没有结果时，列表会显示当前范围内隐藏的文件数。点击「显示全部文件」清除筛选。从搜索、知识库、协作历史或 Git 打开被筛掉的文件时，该文件暂时出现在列表中，筛选偏好保持不变。

## 工作流

纸鸢的整体思路可以概括成一条简单链路：

1. **Collect**：订阅 RSS 或抓取网页，把内容先带回本地 Markdown 工作区
2. **Write & run**：在同一个界面里继续写作、预览、演示和打开终端
3. **Ship**：导出为 PDF、HTML、长图，或发布到 GitHub

## 知识库和项目协作

在文件列表右键选择「加入知识库」。同一份原件可以放进不同的库。打开知识库，选择全部库跨库搜索，或在一个库里勾选资料，交给外部工具整理。核对引用和草稿后保存，主题在工作区的 `Wiki/` 下。原文移动或变更后，在「维护」中修复来源或更新主题。

没有 Markdown 的项目也可以用「协作历史」。项目协作按实际参与且能核实改动的轮次记录任务，一轮中的多次提交可归到同一条任务。对话原文留档需单独开启，只保存在本机。续聊不会回滚项目文件。

## Markdown 协作

在「设置 → AI 协作」中点击「连接 Codex」。纸鸢会安装内置的 Skill 并配置本地 MCP 服务，无需另装 Node.js。连接不会自动共享笔记。也可以让 Codex 主动向纸鸢申请协作。在历史入口分别授权多个会话，按需勾选实时编辑区、参考文档和历史记录。从文件夹右键菜单或笔记的「更多」中选择「Markdown 协作」，将授权范围内的材料交给 Codex 整理、写稿和校对。点击设置旁的历史图标，按任务查看文字结果、新建的笔记和修改建议。可以并排对照、采纳修改或从历史恢复。工作区隐藏目录 `.zhiyuan/` 会随文件夹保存协作历史，分享前请检查。参见[安装和使用指南](docs/markdown-collaboration.md)。

## Git

安装 Git 后，用纸鸢打开仓库根目录，点击左下角的分支图标。普通文件夹可以在这里手动初始化仓库。选择「未提交的更改」查看工作区和暂存区的差异，逐个文件暂存或取消暂存，填写提交说明后即可在本地提交已暂存的内容。选中历史提交和文件，可以左右对照提交前后的内容。纸鸢不会自动推送。

点击分支名旁的「推送」，核对目标分支后确认。首次推送时，点击「发布分支」并选择已配置的远端仓库。纸鸢使用本机 Git 凭据，只推送当前分支的提交，不会自动拉取、强制推送或上传未提交的更改。

点击「拉取」获取当前分支的上游提交。请先处理本地修改、暂存和未跟踪的文件。可以快进时，纸鸢会更新文件和已打开的编辑器。两边各有新提交时，会先显示合并预览，取消预览不会改动工作区或暂存区。

文件列表用 `A` 标出新增、`M` 标出修改、`!` 标出冲突。打开冲突文件后，点击「解决冲突」可在 Git 右栏逐处选择本地、远端、保留双方或手写结果。标记为已解决后，`✓` 表示草稿待应用。确认全部文件后，点击「应用合并并暂存」，检查差异，最后点击「完成合并」。需要推送时请单独确认。

合并预览中的选择保存在本机。再次打开工作区时会核对分支和文件状态。若已在终端发起合并，也可以在纸鸢中处理普通文本冲突并逐个保存和暂存。二进制、路径冲突或超出预览限制的文件请在终端处理。

分支名下方显示待推送和落后的提交数，历史列表中的云朵图标标出每条提交的推送状态。在终端或其他客户端执行 `git push` 或 `git fetch` 后，纸鸢会随本机的远端分支记录自动更新显示。检查状态时不会主动联网。

纸鸢默认在本机 Git 仓库中忽略协作目录 `.zhiyuan/`。以仓库根目录打开工作区后，纸鸢在目录出现时自动将 `/.zhiyuan/` 写入 `.git/info/exclude`，也会检查后来初始化的仓库。共享的 `.gitignore`、已跟踪文件和历史保持原样。可在「设置 → AI 协作 → 自动忽略协作目录」关闭，已有规则会保留。强制添加、复制或同步文件夹仍可能带上本地资料。

## 界面预览

### 深色主题

<img src="apps/landing/public/screenshot-dark.png" alt="纸鸢深色主题截图">

### 浅色主题

<img src="apps/landing/public/screenshot-light.png" alt="纸鸢浅色主题截图">

## 下载

前往 [GitHub Releases](https://github.com/liwenka1/zhiyuan/releases) 下载最新版本。

| 平台        | 安装包               |
| :---------- | :------------------- |
| **macOS**   | `.dmg`               |
| **Windows** | `.exe`               |
| **Linux**   | `.AppImage` / `.deb` |

### macOS 注意事项

由于应用当前未签名，首次打开时 macOS 可能会提示应用“已损坏”。

```bash
xattr -cr /Applications/纸鸢.app
```

执行一次上面的命令后，再重新打开应用即可。

## 本地开发

### 环境要求

- Node.js 20.19 及以上的 20.x 版本，或 22.12 及以上版本
- pnpm >= 9

### 安装依赖

```bash
pnpm install
```

### 启动开发

```bash
# 桌面应用
pnpm dev:desktop

# Landing 页面
pnpm dev:landing
```

### 构建

```bash
# 构建当前平台桌面应用
pnpm build:desktop

# 构建指定平台桌面应用
pnpm build:desktop:win
pnpm build:desktop:mac
pnpm build:desktop:linux

# 构建 Landing 页面
pnpm build:landing
```

### 常用检查

```bash
pnpm lint
pnpm typecheck
pnpm format:check
```

## License

[MIT](LICENSE)
