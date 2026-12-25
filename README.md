# NAS 小邮局 · v0.1.0

一款跑在 NAS 上的文件投递应用：家人在手机上扫二维码，不用注册账号、不用安装 App、不用拥有 NAS，就能把照片、视频或文档上传到指定投递箱。

- 默认纯本地运行，不向任何第三方服务发送文件内容
- 每个家庭成员/用途可以有自己的投递箱
- 支持普通二维码与一次性二维码
- 支持文件有效期、隔离回收站与自动清理
- 上传完成有邮戳动画，提供大字体长辈模式
- 管理端独立口令 + CSRF；上传端只需要有效的二维码令牌
- 首次打开管理端或上传页先展示隐私政策确认，用户主动同意前不加载核心功能；同意记录只保存在当前浏览器

> 当前状态：P0 核心闭环已实现，保留原版界面。后端自动化测试 24 项全部通过；管理端与上传页已用无头浏览器完成交互验收；Docker 镜像已构建并完成容器启动自测。
> 当前测试包为 build 14（`0.1.0.0014`）：已按 UGOS Pro 官方 Docker 应用流程生成 `amd64` / `arm64` 两个 UPK 测试包（含正式 `ugcli 1.1.0.31` 校验与 Linux 环境打包）；尚未在真实绿联 NAS 上安装验证（需要平台设备签名/开发授权）。

![管理端投递箱](docs/screenshots/admin-mailboxes.png)

![新建投递箱：选择共享文件夹与子目录](docs/screenshots/admin-mailbox-picker.png)

![手机上传页](docs/screenshots/upload-mobile.png)

## 功能范围

### 已实现（P0 核心）

| PRD 编号 | 能力 |
|---|---|
| F1 | 投递箱创建、编辑、停用/启用、删除；绑定授权目录下的相对子目录；单文件上限、单令牌累计上限、默认保存天数、一次性二维码开关 |
| F2 | 令牌只存 HMAC 哈希；新令牌密钥由内部密钥按令牌 ID 派生，可在历史记录中再次展示二维码（旧令牌不可恢复）；二维码/链接包含令牌 ID 与 `#` 片段密钥；普通/一次性类型；TTL 10 分钟–2 小时；复制、下载、打印；撤销；constant-time 比较 |
| F3 | 移动端优先上传页；多选文件、并发上传（默认 2）、单文件进度与整体结果；长辈模式；邮戳动画；明确错误提示 |
| F4 | UUID 重命名 + 原始文件名入库；扩展名黑名单；内容 MIME 识别；扩展名/MIME 双重拦截；大小/令牌/全局配额；IP/令牌/全局三级限流；临时隔离目录；原子移动；路径穿越与符号链接逃逸防护 |
| F5 | 按投递箱、状态、类型、上传日期、文件名筛选；下载；修改分类与有效期；回收站、恢复、彻底删除、批量操作；到期自动回收与清理 |
| F6 | 加密 SQLite（WAL、busy_timeout、外键）；`mailboxes / tokens / upload_sessions / files / settings / ai_jobs / audit_logs`；数据库在应用数据目录，不在共享目录；密钥文件 `secrets.key` 与数据目录分开权限保护 |
| F7 | 管理端登录/初始化、投递箱、二维码、文件、设置、审计日志页面 |

### 额外完成（P1 的一部分）

- 二维码使用状态：未使用 / 使用中 / 已使用 / 已过期 / 已撤销
- 本地规则分类：图片 / 视频 / 文档 / 其他
- 回收站手动恢复
- 管理端简单统计：今日上传、有效文件、活跃投递箱、已用空间
- 审计日志查看（不记录令牌明文、文件内容，IP 只存摘要）
- 崩溃后 `staging` 文件恢复、启动清理、定时清理

### 未包含（P1 / P2）

- 分片/断点续传（大视频）
- 缩略图与视频首帧
- 基于 EXIF 时间/设备、文件名关键词的进阶本地规则分类
- 审计日志导出
- 云端 AI 分类（P2，当前版本固定关闭，管理端开关禁用，服务端拒绝开启）
- 文件夹上传、多管理员、WebDAV/同步、ClamAV、跨 NAS 同步

## 快速开始

### 方式一：Docker Compose（推荐）

要求：Docker 24+ / Docker Compose v2，建议 NAS 上使用 Linux x86_64 或 arm64 环境。

```bash
cp .env.example .env
# 编辑 .env：至少把 POSTOFFICE_HOST_SHARED_DIR 改成 NAS 上要授权给应用的共享目录
docker compose up -d --build
docker compose logs -f postoffice
```

首次启动且未设置 `POSTOFFICE_ADMIN_PASSWORD` 时，容器日志会打印一次性安装码：

```text
============================================================
 NAS 小邮局 首次启动：请打开 /admin/ 并使用下面的安装码初始化
 安装码: XXXX-XXXX-XXXX-XXXX
============================================================
```

打开 `http://<NAS IP>:8080/admin/`，输入安装码并设置管理员口令。安装码只对本次进程启动有效，初始化后立即失效。

也可以通过 `.env` 直接指定管理员口令和安装码：

```dotenv
POSTOFFICE_ADMIN_PASSWORD=至少8位的强口令
# 或使用一次性安装码
# POSTOFFICE_SETUP_CODE=ABCD-1234-EFGH-5678
```

> 生产/局域网正式使用前，强烈建议配置 HTTPS 反向代理，并在管理端“设置”里把“上传链接主机地址”设置为 HTTPS 地址。手机必须能访问该地址，二维码才能正常扫码上传。详见 [部署说明](docs/DEPLOYMENT.md)。

### 方式二：本地直接运行

要求：Node.js **24+**，npm。数据库使用 `better-sqlite3-multiple-ciphers`（带加密能力，需安装原生模块）。

```bash
npm ci
# Linux / macOS
POSTOFFICE_DATA_DIR=./data POSTOFFICE_SHARED_ROOT=./shared npm start

# Windows PowerShell
$env:POSTOFFICE_DATA_DIR = ".\data"; $env:POSTOFFICE_SHARED_ROOT = ".\shared"; npm start
```

打开 `http://127.0.0.1:8080/admin/`。数据库写入 `./data/postoffice.db`，文件写入 `./shared` 下投递箱绑定的子目录。

## UGOS Pro / UPK 测试包

已生成可手动安装测试的 UPK（**开发自测包，不是应用中心上架包**）：

```text
dist/upk/amd64_nasync_com.personal.naspostoffice.app_0.1.0.0009.upk   # x86_64 NAS（历史包）
dist/upk/arm64_nasync_com.personal.naspostoffice.app_0.1.0.0009.upk   # ARM64 NAS（历史包）
dist/upk/amd64_nasync_com.personal.naspostoffice.app_0.1.0.0011.upk   # x86_64 NAS（历史包）
dist/upk/arm64_nasync_com.personal.naspostoffice.app_0.1.0.0011.upk   # ARM64 NAS（历史包）
dist/upk/amd64_nasync_com.personal.naspostoffice.app_0.1.0.0012.upk   # x86_64 NAS（历史包）
dist/upk/arm64_nasync_com.personal.naspostoffice.app_0.1.0.0012.upk   # ARM64 NAS（历史包）
dist/upk/amd64_nasync_com.personal.naspostoffice.app_0.1.0.0013.upk   # x86_64 NAS（历史包）
dist/upk/arm64_nasync_com.personal.naspostoffice.app_0.1.0.0013.upk   # ARM64 NAS（历史包）
dist/upk/amd64_nasync_com.personal.naspostoffice.app_0.1.0.0014.upk   # x86_64 NAS（当前）
dist/upk/arm64_nasync_com.personal.naspostoffice.app_0.1.0.0014.upk   # ARM64 NAS（当前）
dist/upk/SHA256SUMS.txt
```

- 应用 ID 是测试占位 `com.personal.naspostoffice.app`；正式上架前请替换为你自己的正式 ID（上架后不可修改）。
- **端口模式（build 14 核对）**：官方[《应用端口》](https://developer.ugnas.com/cn/doc/backend/application/app-port.html)文档明确“Docker 应用暂不支持动态端口”，官方 Docker 应用示例也使用固定 `port`。因此本应用作为 `is_docker_app: true` 的应用采用固定端口 `29090` + `open_type: tab`，**不使用 `dynamic_port`**；若平台后续开放 Docker 动态端口，再另做原生/容器适配。
- build 14：按 GPT「Modern Postal Utility」提案重构界面：调整设计 tokens（Inter/系统无衬线、10–14px 圆角、克制阴影）、浅色侧栏与工具栏式管理端、重排投递箱卡片（主操作更突出、次要操作降级）、重做登录页与隐私确认信任文案、收敛手机上传页的纸张装饰；保留原功能、长辈模式、深绿/暖白/邮票红品牌识别。未改 API、数据库与固定端口。
- build 13：按上架合规要求补齐 `license_agreement_link` 与 `source_code_link`，新增[软件许可与第三方开源声明](docs/LICENSE.md)；隐私政策与技术支持页面补充真实可用的邮箱和 GitHub Issues 反馈渠道，移除“开发期/正式上架前待补”措辞；新增**首次使用隐私政策确认层**，管理端与上传页在用户点击“同意并继续”前不初始化核心流程，同意记录仅保存在当前浏览器；文档与内置页面同步更新。未修改业务功能、数据库结构与固定端口方案。
- build 12：新增公开的 [使用帮助](docs/HELP.md)，配置到 UPK 的 `i18n.help`；`author`、`publisher` 改为 `Javen Zou`，`official` 与 `publisher_link` 均指向 GitHub 主页 <https://github.com/JavenZou>；帮助页与隐私页版本说明同步为 build 12。界面、功能与安装参数保持不变，并重新执行完整 UPK 校验打包。
- build 11：项目迁入独立 GitHub 项目仓库 `JavenZou/nas-post-office`；`project.yaml` 的公开隐私政策、技术支持字段改用项目仓库 `docs/` 下文档；界面、功能与安装参数保持不变，回归测试 24 项全部通过，amd64/arm64 镜像已重建并完成完整 UPK 校验打包。
- build 10：保持 build 9 的原版界面与全部既有功能；在 `project.yaml` 补齐公开的隐私政策与技术支持 GitHub 链接，内置帮助页的版本说明同步为 build 10。回归测试 24 项全部通过，amd64/arm64 镜像均已重建，amd64 容器完成启动与构建号自测。
- 公开链接：GitHub 登录名为 `JavenZou`（显示名 Javen Zou）；项目仓库为 <https://github.com/JavenZou/nas-post-office>，隐私政策为 <https://github.com/JavenZou/nas-post-office/blob/main/docs/PRIVACY.md>，技术支持为 <https://github.com/JavenZou/nas-post-office/blob/main/docs/SUPPORT.md>，使用帮助为 <https://github.com/JavenZou/nas-post-office/blob/main/docs/HELP.md>，软件许可与第三方开源声明为 <https://github.com/JavenZou/nas-post-office/blob/main/docs/LICENSE.md>；分别写入 `privacy_policy_link`、`technical_support_link`、`i18n.help`、`license_agreement_link`，`source_code_link` 指向项目仓库，`i18n.official` 与 `i18n.publisher_link` 指向 <https://github.com/JavenZou>。
- build 9：修复 Docker 应用设置为 `open_type: inner` 时桌面窗口只显示 UGOS 桌面的问题，恢复用浏览器标签页打开（`open_type: tab`）。UGOS 的 `inner` 窗口需要原生应用提供 `rootfs_common/www` 桌面前端，而官方 Docker 应用目录只允许 `icon.png` 与 `docker-compose.yaml`，因此 Docker 包无法提供该前端；要真正内置窗口需要另行制作原生应用。
- build 8 已实现并保留：数据库改为加密 SQLite，旧版明文数据库首次启动自动迁移；内部密钥迁移到 `secrets.key`，管理员口令继续使用 scrypt 哈希；新增内置 `/privacy` 隐私政策与 `/support` 技术支持页面，管理端与上传页均可打开。build 7 以来的额外可访问文件夹、自定义二维码地址、二维码再次展示、`#recycle` 过滤和新建子目录功能继续保留。每版镜像使用独立 tag（当前为 `nas-post-office:0.1.0.0014`），升级后可核对“UPK 构建”。
- `dist/upk/` 中保留 build 9、build 11、build 12、build 13 的历史安装包，仅作对照；新安装或升级请使用 `0.1.0.0014`，升级后在“设置 → 运行环境”确认 `UPK 构建 = 0.1.0.0014`。
- 安装时需填写：共享文件夹（挂载为 `/shared`）、管理员口令（至少 8 位）。
- 打开端口：`29090` → 容器 `8080`；安装后访问 `http://<NAS IP>:29090/admin/`。
- 测试安装需要开启 UGOS Pro 的应用开发授权并放置 `ugdev.sig`，详见 [打包与安装说明](packaging/ugos/README.md)。
- 正式上架仍需确认：正式 app_id（当前仍为测试占位）、开发者签名/授权、平台要求的主体与审核材料。公开隐私政策、技术支持、许可与源码链接已配置。

## 使用流程

1. 管理员打开管理端，创建投递箱：填写名称，点击“存放位置”选择共享文件夹和已有子目录，或输入新的子目录名（保存时自动创建），再设置大小限制、默认保存天数等。
2. 进入某个投递箱的“二维码”页，选择普通或一次性二维码、有效期，生成二维码。
3. **二维码可再次展示**：生成后可在二维码历史记录中点击“显示二维码”再次复制、下载或打印；新令牌的密钥可由应用内部密钥重新派生，服务端只保存令牌哈希。build 7 之前生成的旧令牌使用随机密钥，无法恢复，需要撤销后重新生成。请妥善保管应用数据目录和管理员口令。
4. 投递者扫码打开上传页，可一次选择多个文件；页面显示单个文件和整体进度。
5. 上传成功后显示邮戳动画与成功页。普通二维码在 TTL 内可重复使用；一次性二维码按下面的会话语义失效。
6. 管理员在“文件”页查看、下载、修正分类/有效期、移入回收站、恢复或彻底删除。

### 一次性二维码的会话语义

一次扫码对应的页面会话内可以上传多个文件，会话结束时二维码立即失效：

- 点击成功页的“完成投递”会立即结束会话并使二维码失效；
- 成功上传后，页面默认在 30 秒无继续操作后自动结束会话（管理端可配 `一次性会话自动结束`，设为 0 关闭自动结束）；
- 用户关闭/刷新页面时，浏览器会尽力通知服务端结束会话；
- 默认空闲 300 秒后服务端也会结束会话（可配）；
- 在结束时，只要本会话已有成功上传，令牌状态变为“已使用”，再次扫码会看到“二维码已使用”。

普通二维码在 TTL 内可重复使用，管理员可随时撤销；上传页刷新会创建新的上传会话。

### 文件生命周期

```text
上传 → 临时隔离目录 → 校验 → 原子移动到投递箱目录（active）
     → 到达有效期（默认 30 天，可配）→ 移入隔离回收站（recycled）
     → 回收站保留 7 天（可配）→ 物理删除（deleted，保留审计元数据）
```

- 管理员手动“删除”会先把文件移入回收站；回收站中的文件可“恢复”或“彻底删除”。
- 文件有效期可在管理端逐文件修改；恢复文件时会重新按投递箱默认保存天数计算有效期。
- 回收站与临时目录位于共享目录内的 `.postoffice` 隔离区，与收件箱同一文件系统，便于原子 `rename`。

### 存储布局

```text
<POSTOFFICE_DATA_DIR>/                 # 应用安装目录/数据卷，不在共享目录
  postoffice.db                        # 加密 SQLite 数据库
  postoffice.db-wal
  postoffice.db-shm
  secrets.key                          # 数据库与令牌内部密钥（0600，必须和数据库一起备份）

<POSTOFFICE_SHARED_ROOT>/              # 主共享文件夹（安装时选择）
  <投递箱目标子目录>/<uuid>.<扩展名>      # 实际文件，原始文件名在数据库中
  .postoffice/tmp/                     # 临时隔离目录
  .postoffice/recycle/                 # 隔离回收站

<POSTOFFICE_EXTRA_ROOTS_DIR>/          # 可选：平台“可访问文件夹”的挂载点（每个子目录为一个共享根）
  <已授权文件夹>/
```

- `.postoffice` 是应用保留目录，不能作为投递箱目标，也不能用隐藏目录作为目标。
- 文件名使用 UUID 重命名，避免原始文件名带来的路径/编码问题；原始名称、大小、MIME、SHA-256、分类、有效期保存在 SQLite。
- 目标目录逐段检查真实路径，拒绝 `..`、绝对路径、盘符、隐藏目录以及指向授权根目录之外的符号链接/目录联接。
- 投递箱的“共享文件夹”下拉框会显示真实的文件夹名（主共享文件夹也会显示安装时选择目录的文件夹名），额外可访问文件夹与平台应用设置中的授权文件夹同样列出；整卷根目录（如 `volume1`）会被自动隐藏，同名文件夹只保留一个。创建/编辑投递箱时可浏览子目录，或输入新子目录名并在保存时自动创建。

## 配置

### 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` / `HOST` | `8080` / `0.0.0.0` | 监听端口与地址 |
| `POSTOFFICE_DATA_DIR` | `./data`（Docker 为 `/app/data`） | 应用数据目录；SQLite 放这里 |
| `POSTOFFICE_SHARED_ROOT` | `./shared`（Docker 为 `/shared`） | 主共享根目录，可回退读取 `UGAPP_SHARED_DIR` |
| `POSTOFFICE_PRIMARY_ROOT_LABEL` | 空（UPK 为安装时选择的主共享文件夹路径） | 主共享根在界面上的显示名；应用取路径最后一段文件夹名，不再显示泛化的“主共享文件夹” |
| `POSTOFFICE_EXTRA_ROOTS_DIR` | 空（UPK 为 `/ugapp-shared`） | 额外共享根目录；其下每个子目录视为一个共享根（平台授权入口和安装时填写的额外文件夹都会出现在这里） |
| `POSTOFFICE_EXTRA_ROOT_1`…`4` | 空 | 对应 UPK 安装参数 `EXTRA_DIR_1`…`4` 的宿主机路径，仅用于把共享根显示为原文件夹名 |
| `POSTOFFICE_PUBLIC_PORT` | 空（UPK 为 `29090`） | 未显式填写公开地址时，二维码链接自动改用应用直连端口，避免复用绿联云 App 的入口网关地址 |
| `POSTOFFICE_PUBLIC_SCHEME` | 空（UPK 为 `http`） | 直连二维码使用的协议；使用 HTTPS 反向代理时应直接设置“上传链接主机地址” |
| `POSTOFFICE_PUBLIC_BASE_URL` | 空（UPK 安装参数 `PUBLIC_BASE_URL` 可选） | 初始“上传链接主机地址”；也可在管理端设置中修改。自动推断的直连地址仍被平台拦截时，应显式填写 `http://<NAS IP>:29090` 或 HTTPS 域名 |
| `POSTOFFICE_ALLOW_EMBED` | `0` | 可选的嵌入式打开开关：仅允许同主机/localhost 来源 iframe 嵌入；当前 `open_type: tab` 的 Docker UPK 未启用 |
| `POSTOFFICE_FRAME_ANCESTORS` | 空 | 显式指定 CSP `frame-ancestors` 白名单；优先级高于自动生成的同主机/localhost 白名单 |
| `POSTOFFICE_APP_BUILD` | 空（UPK 为 `0.1.0.0014`） | 在管理端“设置 → 运行环境”显示当前 UPK 构建号，用于确认升级是否生效 |
| `POSTOFFICE_ADMIN_PASSWORD` | 空 | 首次启动直接创建管理员（至少 8 位）；不设置则使用安装码初始化 |
| `POSTOFFICE_SETUP_CODE` | 随机 | 自定义首次安装码；未设置时启动日志随机生成 |
| `TRUST_PROXY` | `0` | 位于反向代理后设为 `1`，才会信任 `X-Forwarded-For/Proto` |
| `POSTOFFICE_LOG_REQUESTS` | `1` | 是否打印脱敏后的访问日志 |
| `POSTOFFICE_CLEANUP_INTERVAL_MS` | `60000` | 定时清理间隔，最小生效值 1000ms |
| `TZ` | 系统时区（Docker 为 `Asia/Shanghai`） | 影响日志时间与“今日上传”统计 |

### 管理端设置（可在“设置”页调整）

| 设置 | 默认值 | 说明 |
|---|---|---|
| 默认单文件上限 | 2 GB | 新建投递箱的默认值 |
| 默认单令牌累计上限 | 2 GB | 新建投递箱的默认值 |
| 全局存储配额 | 50 GB | 达到后拒绝新上传 |
| 默认文件保存天数 | 30 天 | 投递箱默认有效期 |
| 默认令牌有效期 | 30 分钟 | 生成二维码的默认值，范围 10–120 分钟 |
| 浏览器并发上传数 | 2 | 前端同时上传文件数 |
| 一次性会话空闲失效 | 300 秒 | 无活动会话结束阈值 |
| 一次性会话自动结束 | 30 秒 | 成功后自动结束倒计时；0 为关闭 |
| 每 IP 每分钟上传次数 | 10 | 失败尝试也计数 |
| 每二维码每分钟上传次数 | 60 | 按令牌限制 |
| 全局每分钟上传次数 | 600 | 单进程全局限流 |
| 回收站保留天数 | 7 天 | 回收站物理删除倒计时 |
| 管理员登录有效期 | 12 小时 | 管理端会话 |
| 审计日志保留天数 | 180 天 | 超期清理 |
| 扩展名黑名单 | exe,bat,cmd,msi,scr,ps1,jar,sh,apk,com,pif,vbs,vbe,js,jse,wsf,wsh,hta,lnk,html,htm,svg,xhtml,swf | 可配置；后端仍按内容检测可执行/主动内容 |
| 上传链接主机地址 | 空 | 二维码链接的协议+域名+端口；建议使用 HTTPS 反向代理 |

> 当前版本 `ai_enabled` 固定为关闭，管理端开关禁用，直接调用 API 尝试开启也会被拒绝。

## 安全与隐私摘要

- 令牌：令牌 ID 随机生成；新令牌的上传密钥（256 bit）由应用数据目录中的内部密钥派生，服务端只保存 HMAC-SHA256 哈希。令牌密钥放在二维码链接的 `#` 片段中，不会随 HTTP 请求发送到服务器，也不写访问日志；拥有应用数据目录的人可以重新派生新令牌密钥，请保护数据目录和管理员口令。
- 上传：临时目录流式写盘 + 大小硬限制 + 内容 MIME 嗅探 + 扩展名/MIME 拦截 + 接收后原子移动；失败清理临时文件。
- 隔离：应用层用令牌与数据库隔离投递箱，不依赖 NAS 文件系统权限作为唯一隔离手段。
- 管理端：独立口令（scrypt 哈希）、HttpOnly + SameSite 会话 Cookie、CSRF Token、Origin 校验、CSP、安全响应头。
- 数据库：本地加密 SQLite，密钥文件 `secrets.key` 与应用数据目录分离权限保护；管理员口令只存 scrypt 哈希，令牌密钥只存 HMAC 摘要；旧版明文数据库首次启动时自动迁移加密。
- 应用内置 `/privacy` 隐私政策与 `/support` 技术支持页面，上传页与管理端侧栏均可打开；应用不申请手机系统权限，仅使用 UGOS 授予的共享文件夹访问能力。
- 隐私：默认无任何外网请求；无统计/遥测；审计日志不保存令牌明文和文件内容，IP 仅保存带服务端盐的摘要。
- 详细说明见 [安全说明](docs/SECURITY.md) 与 [隐私政策](docs/PRIVACY.md)；应用内可直接访问 `/privacy` 与 `/support`。

## 测试与验收

```bash
npm test
```

- 后端自动化测试：24 项，全部通过（令牌、二维码、二维码再次展示、上传、一次性会话、multipart、大小/类型拦截、限流、5 个并发会话、到期回收、重启恢复、路径穿越、管理员鉴权、多共享根目录、整卷目录过滤与同名去重、`#` 系统目录过滤、数据库加密、隐私/技术支持页面、旧版明文数据库加密迁移、v1→v2 数据库迁移等）。
- 浏览器交互验收：管理端登录、投递箱、共享文件夹下拉与目录浏览器、二维码弹窗、文件编辑/回收站/恢复/批量彻底删除、设置保存、一次性二维码撤销；手机视口上传成功页、长辈模式、一次性二维码完成与失效页。见 [自测报告](docs/TEST-REPORT.md)。
- Docker 自测（build 14）：镜像 `nas-post-office:0.1.0.0014` 的 amd64/arm64 版本均构建成功；amd64 镜像加载后管理员登录成功，`/api/admin/me` 返回 `appBuild=0.1.0.0014`、`databaseEncrypted=true`；从镜像请求确认 `/assets/admin.css` 含 build 14 现代管理端主题与浅色侧栏、`/assets/admin.js` 含新投递箱卡片模板、`/assets/upload.css` 含 build 14 上传页主题、确认脚本含信任向文案、`/privacy` 为 build 14。
- 界面走查（build 14）：本地源码服务 + Edge 实测隐私确认新文案、重设计登录页、空投递箱状态、两张示例投递箱卡片、新建投递箱弹窗与真实二维码令牌对应的上传页；登录标题末字孤行已修正。未修改业务 API，`npm test` 24/24 通过。
- 首次使用确认实测（本地源码服务 + Microsoft Edge）：全新浏览器的管理端和上传页均先显示阻断式隐私确认，点击“暂不同意”仍停留在确认层且服务端日志没有 `/api/admin/status` 或上传接口请求；点击“同意并继续”后管理端进入登录页、上传页才开始校验令牌，刷新后不再重复弹窗。同意记录仅写入浏览器 `localStorage` 的 `po_privacy_consent`。
- 100 MB 流式上传在本机回环环境完成（约 0.56 秒，仅作功能验证，不代表 NAS 性能）。
- UPK（build 14）：使用官方 Linux 版 `ugcli 1.1.0.31` 校验通过（`check passed`），并在 Debian 容器内打包生成 `amd64`（95,586,654 字节，SHA-256 `b1978787649a725286f6f6d579508110be782ae7921e5709aa6c494ac5088a1f`）和 `arm64`（95,211,329 字节，SHA-256 `7279b290313164ce5b9063b1f92923058e747d2386ca4823dce80f8f924674a5`）两个 nasync 安装包（`0.1.0.0014`，开发者/发布者为 `Javen Zou`）。已核对双架构 `.product.json`：`version=0.1.0.0014`、`appId=com.personal.naspostoffice.app`、`productSeries=nasync`、`isDockerApp=true`、`allowAddAccessPath=true`、`openType=tab`、固定端口 `29090`（无动态端口字段）；`privacyPolicyLink`、`licenceAgreementLink`、`sourceCodeLink`、`technicalSupportLink`、`appHelpManualLink` 均已写入，`author`/`publisher` 为 `Javen Zou`。产物与 SHA-256 位于 `dist/upk/`。
- **尚未验证**：绿联 UGOS Pro 实机安装/启动、UPK 升级、iOS Safari/Android Chrome/微信内置浏览器的真机上传、反向代理后的真实 HTTPS 网络、NAS 磁盘性能与长期清理稳定性。

## 文档索引

- [使用帮助](docs/HELP.md)
- [API 说明](docs/API.md)
- [部署说明（目录授权、HTTPS 反向代理、备份恢复）](docs/DEPLOYMENT.md)
- [安全说明](docs/SECURITY.md)
- [隐私政策](docs/PRIVACY.md)（应用内 `/privacy`）
- [技术支持](docs/SUPPORT.md)（应用内 `/support`）
- [软件许可与第三方开源声明](docs/LICENSE.md)
- [自测报告与验收对照](docs/TEST-REPORT.md)
- [平台适配与待确认清单](docs/PLATFORM-PENDING.md)
- [UGOS Pro / UPK 打包与安装说明](packaging/ugos/README.md)

## 已知限制与设计取舍

1. **二维码再次展示与密钥派生**：为支持历史二维码回看，build 7 起新令牌的上传密钥由应用数据目录中 `secrets.key` 的 `token_pepper` 按令牌 ID 派生；服务端仍不保存明文密钥，但拥有 `secrets.key` 的人可以重新派生。历史记录中的“显示二维码”调用管理员接口按当前“上传链接主机地址”生成链接；旧版本随机密钥令牌无法恢复，仍需撤销后重新生成。请保护 `secrets.key`、加密数据库备份与管理员口令。
2. **多共享根目录**：支持安装时选择的主共享文件夹、安装/配置时填写的 4 个“额外可访问文件夹”（UPK 路径参数 `EXTRA_DIR_1`–`EXTRA_DIR_4`，单路径、可选、`changeable:true`），以及平台应用设置中新增的“可访问文件夹”（应用安装目录 `shared/` 挂到 `/ugapp-shared`）。Docker 应用在安装后能否追加/删除文件夹仍取决于 UGOS 对可变路径参数的支持；UGOS 生成的路径控件如果没有清空/删除按钮，应用代码无法改变该控件，只能清空参数后保存、重新安装时留空或联系平台确认。额外授权文件夹能否被容器读取也需真机验证；不可用的根会在界面中标记。
3. **管理端独立口令**：尚未复用绿联应用入口鉴权；如平台可注入可信管理员身份，可加适配层。
4. **未做分片/断点续传**：上传为一次性流式请求，适合家庭照片、一般视频；超大视频或弱网中断需要重新上传。反向代理需关闭请求缓冲并设置足够超时。
5. **AI 仅本地规则分类**：云端 AI 属 P2，默认关闭且当前版本未启用；管理端不会发出任何 AI 外网请求。
6. **容器权限**：Docker 镜像默认以 root 运行以兼容 NAS 共享目录挂载；生产环境建议按实际共享目录权限配置 `user` 或 ACL。实际文件以 `0600` 权限写入（应用可通过管理端下载）；如需 NAS 其他账号直接浏览共享目录，请在部署时调整运行用户/目录 ACL。
7. **单进程限流**：IP/令牌/全局限流使用内存滑动窗口，进程重启后计数清零；后续如多实例部署需改为共享存储。
8. **UPK 交付**：已生成 `amd64`/`arm64` 开发自测 UPK 并提供打包工程；仍使用占位 `app_id`，未提交软著/承诺函等上架材料，也未在真实 NAS 上安装验证。公开的隐私政策、技术支持、许可协议与源码链接已补齐；正式上架仍需确认正式 `app_id`、准备主体与审核材料并完成开发者签名/真机验证。
9. **Docker 应用 / 浏览器标签页打开**：当前为 Docker 应用，`open_type: tab`。实测把 Docker 应用设为 `inner` 时，UGOS 桌面窗口无法加载应用前端（官方 Docker 目录不允许 `www` 前端文件），会显示 UGOS 桌面本身，因此 build 9 已恢复 tab。代码保留了可选的受控嵌入能力（`POSTOFFICE_ALLOW_EMBED`），但当前 UPK 未启用。要真正在 NAS 桌面内独立窗口打开，需要另行制作原生应用版本并打包 Node.js 运行时。

## 源码结构

```text
src/
  main.js             # 进程入口
  server.js           # HTTP 服务、路由、静态资源、清理调度
  config.js           # 默认设置与校验规则
  db.js               # 加密 SQLite、密钥文件、迁移、设置、审计
  migrations/         # 数据库迁移 SQL
  security.js         # 管理员口令、会话、CSRF、Origin
  tokens.js           # 令牌校验、上传会话、Cookie、一次性语义
  upload.js           # 原始流/multipart 上传、MIME 校验、错误映射
  files.js            # 回收站、恢复、彻底删除、清理任务
  storage.js          # 授权目录、路径安全、原子移动、staging 恢复
  sniff.js            # 内容 MIME 识别、本地分类
  admin.js            # 管理端 API
  util.js             # 通用工具、限流、错误
public/
  admin/              # 管理端单页
  upload/             # 移动端上传页
  privacy/            # 内置隐私政策页面
  support/            # 内置技术支持页面
  assets/             # CSS、JS、图标
tests/
  api.test.js         # 后端集成测试
  helpers.js          # 测试辅助
docs/                 # 部署、安全、隐私政策、技术支持、测试报告、截图
packaging/ugos/       # UGOS Pro Docker 应用工程（project.yaml、compose、镜像 tar、图标）
packaging/make_icon.py
dist/upk/             # 生成的 amd64 / arm64 UPK 与 SHA256SUMS
Dockerfile
docker-compose.yml
```
