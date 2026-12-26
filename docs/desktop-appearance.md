# 桌面端外观与颜色

「设置 → 通用」提供三项独立偏好，保存在本机，对所有工作区和窗口生效。

- 外观模式可选浅色、深色或跟随系统。
- 强调色可选六种预设或自定义，控制按钮、选中项和键盘焦点框等交互状态。
- 背景色可选默认、暖灰、雾蓝、松绿、藤紫、藕粉或自定义。缩略图随明暗模式和强调色更新，展示文件夹、文件列表和编辑区的背景层次。自定义弹窗可预览三栏底色。

将鼠标移到颜色名称旁的问号上，或用 Tab 键聚焦问号，即可查看用途。按 Esc 先收起说明，设置页保持打开。

两项颜色都支持取色或输入三位、六位十六进制色值。切换预设会保留各自上次输入的颜色。「自定义 → 恢复默认」只重置这一项，强调色恢复蓝色，背景色恢复默认。

## 在组件中选用颜色

| 用途                         | CSS 变量                                                      | 常用样式                                                               |
| ---------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 标题栏和列表、文件夹、编辑区 | `--background`、`--sidebar`、`--canvas`                       | `bg-background`、`bg-sidebar`、`bg-canvas`                             |
| 面板和弹层                   | `--card`、`--popover`                                         | `bg-card`、`bg-popover`                                                |
| 正文、次要信息、辅助信息     | `--foreground`、`--muted-foreground`、`--tertiary-foreground` | `text-foreground`、`text-muted-foreground`、`text-tertiary-foreground` |
| 主按钮及其悬停、文字         | `--primary`、`--primary-hover`、`--primary-foreground`        | `bg-primary hover:bg-primary-hover text-primary-foreground`            |
| 行悬停                       | `--row-hover`                                                 | `hover:bg-row-hover`                                                   |
| 已选行、按下的开关、设置页签 | `--selection`、`--primary`                                    | `bg-selection`、`text-primary`                                         |
| 菜单和补全项的当前操作目标   | `--accent`、`--accent-foreground`                             | `bg-accent text-accent-foreground`                                     |
| 焦点、拖放目标、链接、置顶   | `--ring`、`--link`、`--highlight`                             | `ring-ring`、`text-link`、`text-highlight`                             |
| 选中的文字                   | `--text-selection`                                            | 网页、编辑器与 PDF 文字层共用半透明底色，终端使用实色 `--selection`    |
| 搜索命中                     | `--search-match`、`--search-match-foreground`                 | `bg-search-match text-search-match-foreground`                         |
| 分隔线、输入边框、危险操作   | `--divider`、`--input`、`--destructive`                       | `bg-divider`、`border-input`、`text-destructive`                       |

列表悬停始终用中性底色。真实选中项用淡化的强调色填充整行。选中的子目录被折叠隐藏时，只给可见祖先的图标着色。菜单里的 `--accent` 是选中底色的别名，着色图标使用 `--primary`。

文件类型图标保持类型本身的配色。编辑器和预览用 `--content-foreground` 和 `--content-muted-foreground` 保持正文与注释颜色稳定。Markdown 标题、代码语法和预览使用独立的 `--content-heading`、`--editor-*`、`--preview-*` 和 `--palette-*`。搜索命中、错误提示随明暗模式调整，并保留各自含义。导出内容使用「设置 → 导出」中的配置。

## 颜色来源与更新

- `apps/desktop/src/shared/theme.ts` 定义预设、默认值和持久化格式。两种自定义色分别保存六位 RGB 原值。旧配置没有背景色时使用默认背景，沿用此前的明暗模式和强调色。
- `apps/desktop/src/shared/theme-colors.ts` 为原生窗口和渲染进程计算一致的面板颜色。自定义底色按明暗模式限制亮度和通道差，降低饱和度，保留色相。
- `apps/desktop/src/renderer/src/lib/appearance.ts` 生成实际显示色。在三栏、卡片和选中背景上校验强调色和次要文字色，低于 4.5∶1 时在浅色模式下向黑色调整，在深色模式下向白色调整。主按钮使用对应窗口底色作为文字色。原始色值不随显示色改变。
- `assets/styles/variables.css` 在根节点上将这些基础色映射到具体用途，`assets/main.css` 提供工具类。新增交互状态时先选用已有语义，独立变化的颜色再增加变量。
- 主进程验证并保存偏好后，向窗口广播完整外观。新窗口先读取外观再显示工作区。取色预览仅作用于当前窗口，取消时恢复最近一次已保存的主题，应用后同步到其他窗口。

## 验证

运行 `pnpm build:desktop` 后执行 `pnpm smoke:theme`、`pnpm smoke:documents` 和 `pnpm smoke:search`，分别覆盖两类颜色的设置、同步与恢复，代码高亮隔离，以及文件夹悬停、展开、选中和搜索定位。配色、配置恢复和多级折叠的单元测试在 `tests/core` 中。
