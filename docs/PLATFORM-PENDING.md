# 平台适配与待确认清单

对应 PRD 第 12 节。以下区分“代码已这样实现/默认值”与“仍需平台/真机确认”的内容。UPK 打包工程与 amd64/arm64 测试包已按官方文档生成，真实 NAS 安装与上架审核待平台环境确认。

## 1. UGOS Pro 可授权目录数量与 `UGAPP_SHARED_DIR` 行为

**当前实现**

- 主共享根：`POSTOFFICE_SHARED_ROOT`（UPK 中为安装时选择的共享文件夹，挂载到 `/shared`），否则回退 `UGAPP_SHARED_DIR`。
- 主根显示名：compose 通过 `POSTOFFICE_PRIMARY_ROOT_LABEL=${SHARED_DIR}` 传入宿主机路径，应用只显示最后一段真实文件夹名，不再显示泛化的“主共享文件夹”。
- 额外共享根（显式安装参数）：`project.yaml` 新增 `EXTRA_DIR_1`–`EXTRA_DIR_4`（`type: path`、可选、`changeable: true`），compose 将其挂载到 `/ugapp-shared/extra-1`–`extra-4`，并通过 `POSTOFFICE_EXTRA_ROOT_n` 传入宿主机路径，应用把显示名设为原文件夹名。这样不再依赖平台的 `allow_add_access_path` 就能在安装/配置时增加共享文件夹。
- 列表过滤：`volume1`、`volume2` 这类整卷根目录不展示；显示名相同的共享根只保留一个（主根优先）。
- 额外共享根（平台授权入口）：同时保留 `allow_add_access_path: true`，compose 将应用安装目录的 `shared/` 挂到 `/ugapp-shared`；应用扫描其下每个子目录/链接作为额外共享根。两条路径最终都进入同一个可选共享根列表。
- 数据库 `mailboxes.root_id` / `files.root_id` 记录所属共享根（`primary`、`extra:<目录名>`，显式参数通常为 `extra:extra-1` 等）；支持 v1 数据库自动迁移。
- 每个共享根内仍逐段校验真实路径，不能逃出该根；投递箱目标子目录必须位于所选根内。
- 创建/编辑投递箱时，点击“存放位置”可展开共享文件夹下拉框和子目录列表；可逐级进入并选择，也可以输入新子目录名（保存时创建）。
- 不依赖文件系统权限做投递箱隔离；隔离在应用层用令牌与数据库完成。

**仍需确认**

- UGOS Pro 对 Docker 应用的 `changeable: true` 路径参数是否真的显示“配置”编辑入口并能保存；如果不能，用户需要重新安装并选择 `EXTRA_DIR_1`–`EXTRA_DIR_4`（数据目录和共享目录不会被删除）。
- UGOS Pro 给 Docker 应用启用 `allow_add_access_path` 后，应用安装目录 `shared/` 下具体是软链接还是 bind mount；容器挂载 `./shared` 后这些目录是否实际可读（本次已实现兼容软链接/目录的扫描，但需要真机验证）。
- 平台给容器注入的 `UGAPP_SHARED_DIR` 是单路径还是多路径？多个授权目录时是否有分隔符/环境变量约定？
- 新增/移除额外文件夹后是否需要重启容器才能生效（当前实现每次打开投递箱窗口会重新扫描，不依赖缓存；但容器挂载变化通常需要平台重载应用）。
- 授权目录数量上限、被系统重置权限的表现；是否需要应用启动时自检并提示管理员。

**已实现的多根目录方案**：主根（`SHARED_DIR`）、显式额外根（`EXTRA_DIR_1`–`EXTRA_DIR_4`，路径标签来自原文件夹名）以及平台授权根（`allow_add_access_path`）。每根一个稳定 ID，投递箱与文件记录都保存 `root_id`，不再假设只有一个共享根。

## 2. Docker 自测与 UPK 上架的最短路径、`project.yaml` 字段

**已完成**

- Dockerfile（`node:24-bookworm-slim` 多阶段构建，使用内置预编译的加密 SQLite 原生模块）、docker-compose.yml、健康检查、数据/共享目录卷映射。
- 已在 Linux/amd64 Docker 29.6.2 上构建镜像并运行容器：管理员登录、创建投递箱、令牌生成、上传文件成功，文件落在 `/shared/Family/Uploads/<uuid>.jpg`，数据库与 WAL 位于 `/app/data`。
- 已按官方 UGOS Pro Docker 应用文档建立 `packaging/ugos/` 工程：`project.yaml`、`rootfs_common/docker-compose.yaml`、256×256 图标、amd64/arm64 镜像 tar。
- 已用官方 `ugcli 1.1.0.31` 校验（`ugcli check passed`）并在 Linux 容器内打包，生成 build 14 的 amd64、arm64 两个 `nasync` UPK（版本 `0.1.0.0014`，开发者/发布者为 Javen Zou），放在 `dist/upk/`；build 9、build 11、build 12、build 13 旧包保留作历史对照。
- 打包参数：安装时选择主共享文件夹（挂载到 `/shared`）、最多 4 个可选额外文件夹（`EXTRA_DIR_1`–`EXTRA_DIR_4`，挂载到 `/ugapp-shared/extra-n`）、管理员口令、可选二维码公开地址（`PUBLIC_BASE_URL`）；应用端口映射 `29090:8080`；数据目录 `./data` → `/app/data`；平台可访问文件夹入口 `./shared` → `/ugapp-shared`。
- 镜像 tag：`nas-post-office:0.1.0.0014`，随构建号递增；管理端设置页可通过 `POSTOFFICE_APP_BUILD` 显示当前构建号，便于确认升级后没有继续运行旧镜像。
- build 14 界面重设计：应用 GPT 提案的「Modern Postal Utility」视觉系统，重做全局 tokens、管理端登录、浅色侧栏、投递箱卡片、表单/文件/设置/审计外观、手机上传页与隐私确认信任文案；与 build 13 功能、API、数据库和固定端口一致。
- build 13 合规与端口复核：核对官方[《应用端口》](https://developer.ugnas.com/cn/doc/backend/application/app-port.html)与 [project.yaml 配置说明](https://developer.ugnas.com/cn/doc/tools/project-yaml.html)，Docker 应用不支持 `dynamic_port`，因此继续固定 `port: 29090` 与 `open_type: tab`。按官方开源合规要求新增 `license_agreement_link`（`docs/LICENSE.md`）和 `source_code_link`（项目仓库）；完善隐私政策、技术支持文档及内置页面的邮箱 `javen.zou@outlook.com` 与 GitHub Issues 反馈渠道，移除开发期/待补文案；管理端和上传页新增首次使用隐私政策确认，用户主动同意前不初始化核心流程；未改业务功能与数据库结构。
- build 12 帮助与署名：新增公开使用帮助文档 <https://github.com/JavenZou/nas-post-office/blob/main/docs/HELP.md> 并配置到 `i18n.help`；`author`、`publisher` 改为 `Javen Zou`，`official` 与 `publisher_link` 指向 GitHub 主页 <https://github.com/JavenZou>。界面主体与功能保持稳定版不变。
- build 11 打包：GitHub 登录名改为 `JavenZou` 后，项目源码与文档迁入公开项目仓库 <https://github.com/JavenZou/nas-post-office>；`project.yaml` 的 `privacy_policy_link` 指向 `docs/PRIVACY.md`，`technical_support_link` 指向 `docs/SUPPORT.md`，内置帮助页版本号同步为 build 11。界面、API 与数据迁移保持 build 9 的稳定实现。
- build 8 安全与页面：数据库改为加密 SQLite（better-sqlite3-multiple-ciphers），密钥与令牌 pepper 移到应用数据目录的 `secrets.key`；旧版明文数据库首次启动自动迁移；管理员口令仍为加盐 scrypt 哈希；新增内置 `/privacy` 与 `/support` 页面。
- build 9 打开方式修复：实测 Docker 应用设为 `open_type: inner` 时，UGOS 桌面窗口显示的是桌面本身而不是应用（官方 Docker 目录规范不允许 `rootfs_common/www` 前端目录）。因此恢复 `open_type: tab`，并从 UPK compose 移除 `POSTOFFICE_ALLOW_EMBED=1`；代码仍保留可选的受控嵌入能力但当前未启用。
- QR 链接修正：UPK 设置 `POSTOFFICE_PUBLIC_PORT=29090`、`POSTOFFICE_PUBLIC_SCHEME=http`；未填写公开地址时，二维码使用请求主机名 + 直连端口；如果平台入口 Host 的主机名本身不可直连，在安装配置或管理端设置中填写 `PUBLIC_BASE_URL=http://<NAS IP>:29090`（或 HTTPS 域名）即可固定二维码地址。
- UPK 测试安装步骤见 [packaging/ugos/README.md](../packaging/ugos/README.md)。

**仍需确认/实测**

- 在真实 UGOS Pro NAS 上完成设备签名（`ugdev.sig`）、整机开发授权、手动安装、启动、停止/启动持久化、升级与卸载行为。
- 验证安装/配置中的 `EXTRA_DIR_1`–`EXTRA_DIR_4` 能否在应用配置页修改并在重启后保持；`allow_add_access_path` 授权入口是否在 `./shared` 中可读。
- 验证 `open_type: tab` 在真实 UGOS 桌面/客户端内的标签页打开效果。若未来制作原生应用并使用 `inner`，再验证其 `www` 前端目录、JSSDK/WebView 与 CSP 嵌入白名单。
- 验证从手机端绿联云 App 生成的二维码链接前缀：升级后应能在设置页看到 `UPK 构建 = 0.1.0.0014`；若自动推断的直连地址的主机名仍被平台拦截，填写 `PUBLIC_BASE_URL` 或管理端“上传链接主机地址”为 NAS 局域网 IP/可达域名后重新生成。
- 验证升级加密数据库时 `secrets.key` 在应用数据卷中的持久化、升级/卸载行为；`secrets.key` 丢失后数据库不可恢复，需要纳入备份与升级测试。
- 确认 UGOS 配置页对可选单路径 `EXTRA_DIR_1`–`EXTRA_DIR_4` 是否提供清空/删除按钮；目前应用无法改变平台控件本身。
- 安装参数 `type: path` 选择的共享文件夹如何注入 compose、是否具有写入权限；relative `./data` 目录在应用安装目录中的实际位置与升级保留行为。
- 宿主机 `29090` 是否与目标 NAS 上的其他应用冲突。
- 应用中心对 Docker 应用健康检查、日志、端口、管理员入口、权限声明、图标与多语言元数据的具体要求。
- 应用 ID 目前是测试占位 `com.personal.naspostoffice.app`；正式上架前必须确认并换成正式 ID（上架后不可修改）。隐私政策、技术支持、许可协议、源码链接与开发者信息已补齐；仍需按开发者平台要求准备真实主体资料、自测材料、年龄分级/SBOM（若平台要求）并完成真机验证。

上述内容依赖真实平台环境，无法仅靠本地 `ugcli` 校验替代；packaging 工程可作为后续调整的起点。

## 3. 管理端是否可复用绿联应用入口鉴权

**当前实现**

- 独立管理员口令（scrypt）+ 服务端会话 + CSRF + Origin 校验。
- 尚未解析绿联入口的登录态/用户头。

**待确认**

- 应用入口是否能向应用注入可信的管理员身份（例如经反向代理的签名头/专用 Header/Cookie）？
- 是否允许应用完全依赖平台入口鉴权而不设独立口令？上架规范对“独立管理页必须加本地管理员口令 + CSRF”的要求是否适用于本应用？
- 若平台能注入可信身份：可以增加适配层（仅在明确配置的信任代理后读取并校验），保留独立口令作为回退；不要直接信任客户端可直接设置的 Header。

## 4. 微信内置浏览器大文件上传兼容性

**当前实现**

- 上传页使用 XHR 直接发送文件体（原始流），带上传进度；不使用 Service Worker、不依赖 Flash/ActiveX。
- 单文件上限默认 2GB 可配；没有分片/断点续传。
- 反向代理需要关闭请求缓冲、延长超时；应用端已设置 `requestTimeout = 0`。

**仍需真机确认**

- iOS Safari、Android Chrome、微信内置浏览器下 100MB–2GB 视频上传是否会被系统/微信后台中断。
- 微信内置浏览器对超长请求、后台切换、锁屏的容忍度；是否需要分片上传作为上架前必做项。
- 手机通过局域网 IP、mDNS、HTTPS 自签名证书、反向代理超时等场景的实际成功率。

**建议**：上架前至少用目标 NAS 与两部主流手机（iOS/Android 各一）在微信内完成 100MB 和 1GB 视频上传；若失败率高，把“分片/断点续传”移到 P0。

## 5. 一次性二维码语义（已按建议实现）

PRD 建议：“一次上传会话内可多文件，会话结束失效”。

**当前语义**（详见 [API 文档](API.md#7-上传会话与一次性语义)）：

- 一次扫码对应的 open 会话内可上传多个文件（可以分批，只要会话未结束）。
- 结束方式：点击“完成投递”；成功上传后自动倒计时（默认 30 秒，可配为 0 关闭）；关闭/刷新页面时 `pagehide` keepalive；“空闲超时”（默认 300 秒）后台清理兜底。
- 会话结束时只要已有成功上传，令牌立即 used；再次访问/上传返回 410。
- 成功上传后页面仍保持打开且不操作时，在自动倒计时内二维码仍可用，这是“会话仍 open”的自然结果；若希望上传结束即失效，把自动结束秒数调小即可。

**待确认**：产品是否接受上述“成功后有短暂继续上传窗口”的语义？若要求“首批文件完成即失效”，需要把前端会话结束点改成批次完成，而不是页面会话完成。

## 6. 文件过期默认“移入回收站 7 天”是否可接受

**已实现**：默认 7 天，可配置。文件到期后移入 `<sharedRoot>/.postoffice/recycle/`，到期由后台任务物理删除；管理员可恢复/彻底删除；回收站保留天数可在设置页调整。

**待确认**：7 天是否符合家庭/上架预期；是否需要“到期直接删除”“回收站可关闭”“回收站单独配额”等选项。当前没有单独回收站配额，回收站中的文件仍计入全局存储配额。

## 7. AI 分类首版是否只做本地规则、云端 API 放 P2

**已实现**：

- 首版只做本地规则分类：按内容 MIME + 扩展名归为图片/视频/文档/其他，不调用外部服务。
- `ai_enabled` 设置固定为 0；管理端开关禁用；直接调用设置 API 尝试开启会被拒绝。
- `ai_jobs` 表已预留，但当前没有云端 AI 任务、没有 API Key 输入、没有外网请求。
- 云端 AI 属 P2，当前版本不存在相关代码路径。

**待确认**：上架审核是否要求现在就提供 AI 生成式能力备案，还是本地规则分类无需按生成式 AI 评估；P2 启用云端 AI 时请重新做隐私与合规评估。

## 8. 软著主体与上架资质材料由谁准备

**当前仓库可提供**

- 源码与构建说明（README、Dockerfile、docker-compose.yml）。
- 数据库迁移脚本（`src/migrations/001_init.sql`，应用启动自动迁移）。
- 自测报告与验收对照（`docs/TEST-REPORT.md`）。
- 隐私政策（`docs/PRIVACY.md`，应用内 `/privacy`）与技术支持（`docs/SUPPORT.md`，应用内 `/support`）。
- 安全说明、部署说明、API 文档、验收截图（`docs/`）。
- 真实的测试截图与 Docker 容器自测结果。

**需要项目方/主体准备**

- 软件著作权登记的主体、源程序/文档材料、申请表、代理机构选择与时间排期。
- 上架主体资质（营业执照/开发者主体）、承诺函、隐私政策正式文本（补充主体、联系方式、生效日期）、自测报告盖章/提交格式。
- 如平台要求，生成式 AI 相关备案（当前版本未包含云端 AI）。
- UPK 打包、应用中心审核沟通与上架元数据。

## 9. 其他待确认 / 已知风险

1. **二维码二次展示与内部密钥**：build 7 已实现历史二维码再次展示。新令牌的上传密钥由应用数据目录 `secrets.key` 中的 `token_pepper` 按令牌 ID 派生；数据库只存哈希，但拥有 `secrets.key` 的人可以重新派生密钥。上架前需确认隐私/安全说明是否接受这种“可恢复令牌”的设计；旧版本随机密钥令牌无法恢复。build 8 起数据库文件本身加密，`secrets.key` 必须与数据库一起备份。
2. **HTTPS 强制**：当前对非 HTTPS 主机地址仅警告不拒绝；上架版本是否要求强制 HTTPS（或强制使用平台反向代理）？
3. **文件权限**：应用默认以容器 root 运行、文件 0600。UGOS 上运行用户和共享目录 ACL 需要实测；若要求 NAS 其他账号直接浏览文件，需确定运行用户/权限方案。
4. **反向代理信任**：`TRUST_PROXY` 是全局开关，不是按可信代理 CIDR 白名单；如果反向代理也被暴露，需确认平台入口拓扑，避免错误信任客户端伪造的 X-Forwarded-For。
5. **单进程限流**：内存限流重启清零；若平台要求多实例/高可用，需迁移到共享存储。
6. **病毒扫描**：P2 的 ClamAV 未集成；如果应用中心对文件上传类应用要求查毒，需要提前确认。
7. **上传进度准确性**：XHR 上传进度是客户端发送进度；当达到 100% 后页面会显示“正在校验并保存…”，服务端校验/移动期间不会误报已完成。真实大文件进度待真机验证。
8. **多管理员/权限矩阵**：明确为非目标；当前只有一个管理员口令。
9. **Docker 应用与 NAS 内置打开**：当前仍为 Docker 应用，`open_type: tab`。官方 Docker 应用目录规范只允许 `icon.png` 与 `docker-compose.yaml`，没有原生应用的 `rootfs_common/www` 前端目录；实测将 Docker 应用设为 `inner` 时，桌面窗口只显示 UGOS 桌面本身。要真正内置打开，需要另行制作原生应用（把 Node.js 24 运行时与桌面前端打进原生包并验证权限与启动模型），本期未做。代码保留了可选的受控嵌入配置 `POSTOFFICE_ALLOW_EMBED`/`POSTOFFICE_FRAME_ANCESTORS`，但当前 UPK 未启用。

## 10. M0 平台验证建议清单

- [ ] 在目标 UGOS Pro 版本上完成设备签名/开发授权，手动安装 amd64 或 arm64 的 UPK 测试包。
- [ ] 确认安装参数选择的共享目录挂载与可写权限、应用安装目录 `./data` 的持久化与升级保留，以及 `29090` 端口占用情况。
- [ ] 用 NAS 自带反向代理或 Nginx 配 HTTPS，验证上传链接可达、Cookie Secure、`TRUST_PROXY=1` 下 IP 限流拿到真实客户端 IP。
- [ ] iPhone Safari、Android Chrome、微信内置浏览器各完成：扫码 → 多选图片/视频 → 进度 → 邮戳 → 一次性二维码失效。
- [ ] 目标网络下测试 100MB 与 1GB 视频上传、弱网/后台切换/锁屏中断；决定是否把分片上传提前到 P0。
- [ ] 完成 UPK 安装、启动、停止/启动持久化、升级、卸载测试（打包与 `ugcli check` 已完成）。
- [ ] 向平台确认管理端入口鉴权、AI 合规、病毒扫描和文件权限要求。
