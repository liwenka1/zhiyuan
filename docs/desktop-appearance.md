# 桌面端外观与颜色

用户在「设置 → 通用」选择外观模式和主题色。外观模式控制浅色、深色或跟随系统，主题色控制界面中的交互状态。两个偏好保存在本机，对所有工作区和窗口生效。

## 在组件中选用颜色

| 用途                         | CSS 变量                                                      | 常用样式                                                               |
| ---------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 窗口、面板、弹层             | `--background`、`--card`、`--popover`                         | `bg-background`、`bg-card`、`bg-popover`                               |
| 正文、次要信息、辅助信息     | `--foreground`、`--muted-foreground`、`--tertiary-foreground` | `text-foreground`、`text-muted-foreground`、`text-tertiary-foreground` |
| 主按钮及其悬停、文字         | `--primary`、`--primary-hover`、`--primary-foreground`        | `bg-primary hover:bg-primary-hover text-primary-foreground`            |
| 行悬停                       | `--row-hover`                                                 | `hover:bg-row-hover`                                                   |
| 已选行、按下的开关、设置页签 | `--selection`、`--primary`                                    | `bg-selection`、`text-primary`                                         |
| 菜单和补全项的当前操作目标   | `--accent`、`--accent-foreground`                             | `bg-accent text-accent-foreground`                                     |
| 焦点、拖放目标、链接、置顶   | `--ring`、`--link`、`--highlight`                             | `ring-ring`、`text-link`、`text-highlight`                             |
| 选中的文字                   | `--text-selection`                                            | 网页、编辑器与 PDF 文字层共用半透明底色，终端使用实色 `--selection`    |
| 搜索命中                     | `--search-match`、`--search-match-foreground`                 | `bg-search-match text-search-match-foreground`                         |
| 分隔线、输入边框、危险操作   | `--divider`、`--input`、`--destructive`                       | `bg-divider`、`border-input`、`text-destructive`                       |

列表悬停始终用中性底色。真实选中项用浅主题色填充整行。选中的子目录被折叠隐藏时，只给可见祖先的图标着色。菜单里的 `--accent` 是选中底色的别名，着色图标使用 `--primary`。

文件类型图标保持类型本身的配色。Markdown 标题、代码语法和预览使用独立的 `--content-heading`、`--editor-*`、`--preview-*` 和 `--palette-*`。搜索命中、错误提示随明暗模式调整，并保留各自含义。导出内容使用「设置 → 导出」中的配置。

## 颜色来源与更新

- `apps/desktop/src/shared/theme.ts` 定义明暗底色、预设、默认值和持久化格式。自定义色保存六位 RGB 原值，切换预设时保留上次自定义色。「恢复默认」重置为蓝色。
- `apps/desktop/src/renderer/src/lib/appearance.ts` 生成实际显示色。根据选中背景校验主色文字，低于 4.5∶1 时在浅色模式下向黑色调整，在深色模式下向白色调整。主按钮使用对应窗口底色作为文字色。原始色值不随显示色改变。
- `assets/styles/variables.css` 在根节点上将这些基础色映射到具体用途，`assets/main.css` 提供工具类。新增交互状态时先选用已有语义，独立变化的颜色再增加变量。
- 主进程验证并保存偏好后，向窗口广播完整外观。新窗口先读取外观再显示工作区。取色预览仅作用于当前窗口，取消时恢复最近一次已保存的主题，应用后同步到其他窗口。

## 验证

运行 `pnpm build:desktop` 后执行 `pnpm smoke:theme` 和 `pnpm smoke:search`。前者覆盖主题色的设置、同步、恢复及窄窗口布局，后者覆盖文件夹悬停、展开、选中和搜索定位。配色、配置恢复和多级折叠的单元测试在 `tests/core` 中。
