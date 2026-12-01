# Vault Unified

Vault Unified 是面向个人使用的 Windows 密码管理器。密码加密保存在这台设备上；你可以添加、搜索和复制密码，设置自动加密备份，并按需连接已有的外部密码服务。

**v1.4.3** [Windows 正式版](https://github.com/PureSaber/vault-unified/releases/tag/v1.4.3)，改进切换页面时的加密草稿恢复、连接首次导入和复杂登录页面的浏览器填充。详见[版本说明](docs/release-v1.4.3.md)和[安装步骤](docs/personal-edition-start.md)。

## 开始使用

### 1. 下载 Windows 安装包

前往 [最新版本下载页](https://github.com/PureSaber/vault-unified/releases/latest)，下载以下任一种文件：

- `*-setup.exe`：常用安装方式；
- `*.msi`：适合偏好 Windows Installer 的用户。

Vault Unified 当前正式支持 Windows。请只从本仓库的 GitHub Releases 下载，并保留安装包直到确认新版本能正常解锁和备份。

v1.3.0 的 EXE 和 MSI 未进行 Authenticode 代码签名。下载后请核对 [发布记录](docs/release-record-v1.3.0.md)中的文件名、字节数和 SHA-256；哈希核对不等于发布者签名验证。

### 2. 创建保险库

打开 Vault Unified，选择“创建新保险库”，设置并确认主密码。密码会在这台设备上加密保存。主密码无法由项目维护者找回，请把它记录在安全的离线位置。

创建完成后会进入空的“密码”页面；不需要先连接其他服务。

### 3. 添加第一条密码

在“密码”页面选择“添加密码”，填写网站或应用名称、用户名和密码，然后保存。需要时可填写网站地址和备注；标签、验证器密钥、自定义字段、附件和历史信息位于“更多选项”。

返回密码列表后，可以搜索条目并直接复制密码。显示的密码会自动隐藏，切换页面或窗口失焦时也会隐藏。

v1.4.0 可从“密码 → 从浏览器导入”导入 Chrome／Edge 导出的 CSV，先预览重复项和异常记录，再确认保存。v1.3.0 发布包不含此功能，详见[浏览器密码导入](docs/browser-password-import.md)。

### 4. 设置备份

进入“安全与恢复 → 自动保护”，选择备份文件夹，再保存并启用自动加密备份。在“备份”子页面可以立即创建并验证一次备份。

- **加密备份**用于电脑或保险库文件损坏后的日常恢复。
- **紧急恢复包**用于忘记主密码或迁移等特殊情况；恢复码应与恢复包文件分开、离线保存。
- **明文导出**只适合短期迁移，不是备份；使用后应立即删除。

### 5. 安装浏览器扩展

在同一 [GitHub Release](https://github.com/PureSaber/vault-unified/releases/latest) 下载 `Vault-Unified-Browser-Extension-v<版本>.zip`：

1. 解压 ZIP；
2. 在 Chrome 或 Edge 打开扩展管理页并启用开发者模式；
3. 选择“加载已解压的扩展程序”，选中解压目录；
4. 回到桌面端“连接”页面，生成一次性配对码；
5. 在扩展中输入配对信息。

扩展只在用户打开扩展并明确选择条目后填充。多表单、改密页面、iframe 或其他无法安全判断的页面会拒绝静默填充。完整步骤见 [浏览器扩展安装说明](docs/browser-extension-install.md)。

v1.4.0 支持可选的输入框账号选择：按网站开启后支持分步登录、动态表单、
快捷键和验证码；跨网站内嵌表单需额外确认。默认关闭，不自动提交登录。

## 日常使用

v1.4.0 桌面端的主要入口：

- **密码**：添加、搜索、复制和编辑条目；
- **安全与恢复**：自动锁定、备份、验证和恢复；
- **连接**：可选外部密码服务、同步状态和浏览器配对；
- **分享**：限时链接和独立家庭共享库；
- **设置**：语言、快捷搜索、Windows Hello、签名更新；
- **快捷搜索**：键盘选择和复制账号；
- **立即锁定**：锁定当前会话。个人版编辑器已加密保存的草稿可在解锁后继续编辑。

外部密码服务完全可选。无冲突时不会显示冲突入口；正常同步状态不会占用主要界面。任何导入、删除、同步覆盖或恢复操作都应先显示预览并要求明确确认。

## 隐私与安全

密码在本地加密保存，不包含遥测或用户追踪。详见[隐私与数据说明](docs/privacy-and-data-boundaries.md)和[安全报告政策](SECURITY.md)。

### 同步到 Bitwarden 后，密码如何受到保护？

可以把密码库想成一个“大保险箱”，把真正的加密钥匙放在另一个“小钥匙盒”里。你的 **Bitwarden 主密码**用来生成打开钥匙盒所需的密钥；它是你记住的口令，不是需要从旧电脑复制的私钥文件。

通过官方 Bitwarden CLI 同步时，数据先在本机加密，云端保存的是锁着的保险箱和钥匙盒。加密结构是公开的，知道盒子的用途不等于能打开它；保护依靠加密密钥和主密码的强度。

下面是 Bitwarden 主密码解锁流程的简化示意：

```mermaid
flowchart TD
    A[输入 Bitwarden 主密码] --> B[本机结合账号参数生成解锁密钥]
    B --> C[打开从云端下载的加密钥匙盒]
    C --> D[取出真正的加密钥匙]
    D --> E[解开下载的密码库密文]
    E --> F[显示账号密码]
```

密钥结构和实现细节见 [Bitwarden 官方安全白皮书](https://bitwarden.com/help/bitwarden-security-white-paper/)。

### 电脑坏了，如何取回密码？

对于**已经成功同步到 Bitwarden 的条目**，在新电脑上登录同一 Bitwarden 账号，完成已启用的两步验证，并输入 Bitwarden 主密码，就能在新电脑上下载和解密。旧电脑损坏不会让这些云端内容消失；这里使用的是 Bitwarden 主密码，与 Vault Unified 本地保险库的主密码分别设置。

**Vault Unified 默认将数据加密保存在本机。**启用连接不等于条目已经上传；尚未同步的条目需要从本地加密备份恢复。Bitwarden 条目同步也不等于完整保险库备份，附件、历史等本地内容的支持范围见[同步字段支持](docs/sync-field-support.md)。请将加密备份另存一份到其他设备或存储位置，避免电脑和唯一备份一起损坏；完整迁移步骤见[换电脑指南](docs/computer-migration.md)。

### 忘记主密码怎么办？

云端密文不能直接找回 Bitwarden 主密码，需要依靠事先配置且仍可用的其他解锁或恢复方式。对于 Vault Unified 本地保险库，可以提前创建[紧急恢复包](docs/computer-migration.md)，并将恢复码与恢复包分开保存。

## 可选的外部连接

“连接”页面可按需配置 Bitwarden、KeePassXC、gopass 或 Proton Pass。每个来源都有安装检查、缺少项提示、配置、连接测试和首次导入预览。默认不会启用任何来源，也不会把新导入条目自动推送到外部服务。

这些服务可能需要各自的官方命令行工具、账户或付费方案。普通本地使用无需安装它们。高级安装与凭据边界见 [集成凭据说明](docs/integration-credentials.md) 和 [同步字段支持](docs/sync-field-support.md)。

## 面向开发者

只有参与源码开发时才需要克隆仓库、安装 Python/Node/Rust 或使用命令行。Windows 环境、依赖安装、完整测试命令、PR 规则和安全要求统一记录在 [CONTRIBUTING.md](CONTRIBUTING.md)。

最小源码测试流程：

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -e ".[dev]"
.\.venv\Scripts\pytest -q

Set-Location apps\desktop
npm ci
npm run lint
npm run build
npm run test:ui:install
npm run test:ui
```

CLI、外部适配器、存储格式、加密实现和后台服务属于高级维护内容。主要技术文档：

- [功能冻结与安全契约](docs/feature-freeze-v1.3.md)
- [产品信息架构](docs/product-information-architecture.md)
- [术语规范](docs/ux-terminology.md)
- [Vault 格式兼容](docs/vault-format-compatibility.md)
- [加密与密钥管理](docs/vault-v3-cryptography.md)
- [原子写入和崩溃恢复](docs/atomic-storage-recovery.md)
- [安全同步预览](docs/safe-sync-preview.md)
- [导入预览与撤销](docs/import-preview-and-undo.md)
- [备份保留与恢复](docs/backup-retention-and-restore.md)
- [浏览器扩展安装](docs/browser-extension-install.md)

## 发布与项目治理

- 许可证：[MIT](LICENSE)
- 贡献指南：[CONTRIBUTING.md](CONTRIBUTING.md)
- 行为准则：[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- 安全政策：[SECURITY.md](SECURITY.md)
- v1.3.0 发布记录：[docs/release-record-v1.3.0.md](docs/release-record-v1.3.0.md)
- v1.3 发布验收记录：[docs/release-readiness-v1.3.md](docs/release-readiness-v1.3.md)
- 真实新手测试计划：[docs/usability-test-plan.md](docs/usability-test-plan.md)


GitHub: https://github.com/PureSaber/vault-unified
