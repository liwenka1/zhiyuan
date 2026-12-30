# 测试与发布门禁

项目把测试分成几层，每层解决不同问题：

- `pnpm test:core`：安全策略和关键源码约束的快速门禁。它保留静态断言，不能替代运行时测试。
- `pnpm test:unit`：运行时行为测试。目前覆盖持久化队列、工作区扫描、文件监听、配置回滚和窗口关闭握手。
- `pnpm typecheck:tests`：单独检查测试源码，避免测试本身因为类型错误失效。
- `pnpm test:unit:coverage`：生成 V8 覆盖率文本、JSON 摘要和 HTML 报告。当前先报告，不设置全局阈值。
- `pnpm verify:desktop-build`：确认 main、preload、renderer 入口和应用版本都存在且有效。
- `pnpm smoke:desktop`：通过真实路径与符号链接别名冷启动生产产物，确认指定的临时笔记自动选中、工作区外图片能通过实际协议请求显示、媒体协议能返回正确的字节范围，编辑后核对实际落盘并等待应用正常退出。传入打包应用的可执行文件路径可验证 PNG 和 HTML 资源包导出，打包应用还会检查内置工具数量、连接更新、终端启动和命令输出。
- 构建后运行 `pnpm smoke:attachments`，在隔离的 Electron 工作区拖入 Markdown、同级图片和嵌套目录，检查分栏预览缺图恢复、正文与磁盘内容不变、列表开关持久化、隐藏文件搜索、重名处理及正文相对引用的保存。
- 构建后运行 `pnpm smoke:documents`，用隔离的 Electron 工作区生成样本，覆盖 Markdown、文本和代码、CSV、TSV、HTML、MDX、PDF、Office、OpenDocument、RTF、EPUB 和不支持的文件。检查文本和代码直接进入编辑器、工具栏只为有独立预览的格式提供切换、全文搜索定位、代码折叠与主题切换、查找后编辑并切换文件的实际落盘、静态预览隔离、PDF 翻页缩放、多工作表切换以及损坏文件的处理。旧版 `.doc` 样本通过 macOS 自带的 `textutil` 生成。
- 构建后运行 `pnpm smoke:search`，在隔离的 Electron 工作区新建并拖动子目录，用中文输入法搜索未打开的笔记，检查搜索范围、选中命中行、展开目录、滚动长列表和修改后的再次搜索。测试只创建并编辑临时文件。
- 构建后运行 `pnpm smoke:theme`，在隔离配置下打开两个窗口，检查三栏底色、强调色、各自的自定义预览与取消、跨窗口同步、重新加载、分别恢复默认和无效颜色处理。
- `pnpm build:desktop`：执行桌面端类型检查和生产构建。

新增涉及持久化、文件系统、工作区切换、IPC 或窗口生命周期的代码时，应优先补运行时行为测试；只有输入策略或源码结构约束才使用 `test:core` 的静态检查。

- `pnpm smoke:git` 与 `pnpm smoke:git-pull` 使用临时仓库和本地远端，检查提交、推拉、合并冲突、按文件或差异块恢复，以及本机忽略规则在终端中的效果。
- `pnpm smoke:collaboration` 检查授权和撤销、审阅、编辑冲突、损坏单条记录后的恢复及清理保护。`pnpm smoke:project` 检查纯代码项目、按轮次归组与对话续聊。`pnpm smoke:agents` 检查并行协作的隔离。
- `pnpm smoke:knowledge` 检查资料复用、跨库搜索和单库故障恢复。`pnpm smoke:terminal` 检查切换视图时的终端会话与焦点。
- 需要单独验证真实模型时，使用已登录的客户端运行 `ZHIYUAN_LIVE_TEST=1 pnpm test:unit tests/core/knowledge-agent.test.ts` 和 `ZHIYUAN_LIVE_TEST=1 pnpm smoke:knowledge`。会处理临时样本并消耗模型额度。详见[协作测试](markdown-collaboration.md)。

CI 执行类型、格式、核心安全、单元测试和构建检查，保存覆盖率报告。Linux 虚拟显示环境还会运行启动、协作、知识库和 Git 回归。在非拉取请求的 CI 运行中，三个系统分别打包并启动应用。各平台的实际安装升级、签名、公证或分发后的首次启动仍需单独验证。

## 桌面端发版

只做验收时运行 **CI**，不会上传发布包。**Release Desktop App** 会推送版本和标签，仅在确认正式发布时运行。若从 `0.1.6` 升至 `0.2.0`，必须显式填写 `0.2.0`。

- **留空**时，工作流读取 `apps/desktop/package.json` 并递增补丁版本，如 `0.1.6` → `0.1.7`。预发布版会直接转正，如 `0.2.0-beta.1` → `0.2.0`。版本提交和新标签一同推送，遇到冲突会停止。
- **指定版本**时，可填写 `0.2.0` 或 `v0.2.0`。如需重发同一版本，请明确填写原版本号。若此前已推送版本提交，重新留空发起工作流会计算下一个版本。
- **直接推送标签**时，标签须与桌面端版本一致。工作流会验证版本并打包，保留原版本号。

本地运行 `pnpm exec vitest run tests/core/release-version.test.ts` 可验证版本计算和标签校验，测试不会推送代码或创建发行版。
