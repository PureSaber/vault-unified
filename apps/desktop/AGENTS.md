# Vault Unified桌面端

项目开发与验收要求见根目录[CONTRIBUTING.md](../../CONTRIBUTING.md)。本目录的设计实现以当前代码及[设计令牌说明](references/vault-design-tokens.md)为准。

- 核对[src/main.tsx](src/main.tsx)的样式加载顺序、[src/tokens.css](src/tokens.css)的主题令牌及[src/refresh.css](src/refresh.css)的布局和组件覆盖。
- 保留浅色、深色、跟随系统三种选择，以及首次绘制前的主题处理。新增样式复用当前令牌，勿从旧工具库快照复制固定深色配色或类名。
- 设计和项目约定在本仓维护；agent-toolkit提供通用设计方法，不是本项目技术栈、颜色值或组件结构的维护位置。
- 文案遵循[用语约定](../../docs/ux-terminology.md)，交互修改核对[信息架构](../../docs/product-information-architecture.md)及当前任务涉及的契约。
- UI验证使用生成数据和隔离环境；保持现有查看、编辑、取消、解锁、遮挡与恢复行为。变更说明区分源码/渲染层与打包应用的实际验证范围。
