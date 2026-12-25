# 自测报告

- 版本：v0.1.0（基线报告为 build 9，测试日期 2026-12-23；build 14 增量验证见下方）
- 测试环境：Windows（DSH 工作区）；Node.js v24.18.0；npm 12.0.1；Docker 29.6.2 (linux/amd64)；Microsoft Edge（首用确认交互走查）
- 代码状态：当前构建 **0.1.0.0014**（build 14）：应用 GPT「Modern Postal Utility」界面重构，保留 build 13 的合规元数据与首次隐私确认；`npm test` 24 项全部通过；界面走查与容器/UPK 打包验证见下方。

## build 14 增量验证（2026-12-25）

- 界面范围：应用 GPT 的 Modern Postal Utility 提案，重设全局色彩/字体/圆角/阴影 tokens；管理端由深色装饰侧栏改为浅色工具型导航，登录页改为 20px 桌面卡片与无衬线标题；投递箱卡片仅保留状态、文件数、有效二维码和单文件上限，二维码为主操作，编辑/停用/删除降级为文本操作；二维码弹窗增加「投递凭证」引导；上传页移除大面积纸张纹理与渐变，统一米白/深绿/邮票红；隐私确认改用「文件保存在哪里 / 谁可以查看 / 由你决定」的信任说明。原有 API、功能、数据库、长辈模式不变。
- 自动化：`npm test` 24/24 通过；新增对 build 14、隐私确认页面、脚本引用的断言通过；`node --check` 检查 admin.js / upload.js / privacy-consent.js。
- 浏览器走查：Edge 下核对新登录页、隐私确认、空状态、两张示例投递箱卡片、新建投递箱弹窗、有效二维码的手机上传页；页面样式与交互正常，二维码与投递链接由真实 API 生成。修正了首轮登录页主标题末字孤行（缩小标题字号），复查已正常两行显示。
- 镜像：`docker buildx build --platform linux/amd64` 与 `linux/arm64` 均基于最终源码构建 `nas-post-office:0.1.0.0014`，分别导出到 `packaging/ugos/rootfs_{amd64,arm64}/images/nas-post-office-0.1.0.0014.tar`（96,358,912 / 96,158,720 字节）。amd64 镜像启动冒烟：管理员登录成功，`/api/admin/me` 返回 `appBuild=0.1.0.0014`、`databaseEncrypted=true`；从镜像请求 `/assets/admin.css`、`/assets/admin.js`、`/assets/upload.css`、`/assets/privacy-consent.js`、`/privacy`，确认包含 build 14 标识、浅色侧栏、新卡片模板、上传页主题、信任向确认文案及 build 14 隐私页。
- UPK（build 14）：在 `debian:bookworm-slim` 容器内使用官方 Linux 版 `ugcli 1.1.0.31` 执行 `ugcli check --path /work`（**check passed**）与 `ugcli pack --arch all --build 14 --product-series all`，生成 amd64/arm64 两个 `nasync` UPK。双架构 `.product.json`：`version=0.1.0.0014`、`appId=com.personal.naspostoffice.app`、`productSeries=nasync`、`isDockerApp=true`、固定 `port=29090`、`openType=tab`、无动态端口；隐私政策、许可协议、源码、技术支持、使用帮助链接与 `Javen Zou` 作者/发布者字段均保留。
- 产物：`amd64_nasync_com.personal.naspostoffice.app_0.1.0.0014.upk`（95,586,654 字节，SHA-256 `b1978787649a725286f6f6d579508110be782ae7921e5709aa6c494ac5088a1f`）；`arm64_nasync_com.personal.naspostoffice.app_0.1.0.0014.upk`（95,211,329 字节，SHA-256 `7279b290313164ce5b9063b1f92923058e747d2386ca4823dce80f8f924674a5`）。已复制至 `dist/upk/`，SHA256SUMS 全部校验通过。
- **仍需人工确认**：真实 NAS 安装/升级与设备签名；正式 app_id；各平台上架材料。未把界面走查等同于所有业务弹窗的穷尽回归（API 回归 24/24 通过，原有业务逻辑未改）。

## build 13 增量验证（2026-12-25）

- 版本范围：`packaging/ugos/project.yaml` 新增 `license_agreement_link`（[docs/LICENSE.md](../docs/LICENSE.md)）与 `source_code_link`（项目仓库），按官方 project.yaml 文档满足开源组件公示要求；隐私政策、技术支持、使用帮助、许可声明与应用内置 `/privacy`、`/support` 同步更新，公开可用联系方式为 `javen.zou@outlook.com` 与 GitHub Issues；移除“开发期/正式上架前待补”措辞。
- 首次使用确认：新增本地脚本 `public/assets/privacy-consent.js` 与样式。管理端与上传页初始为 `privacy-pending`；用户主动点击“同意并继续”前不执行 `init()`，因而管理端不请求 `/api/admin/status`、上传页不校验令牌或不创建上传会话。点击“暂不同意”只显示说明并停留在确认层，无法绕过。同意后仅在当前浏览器 `localStorage` 保存 `po_privacy_consent`（政策版本 `2026-12-25` 与确认时间），刷新不再弹出；隐私政策与技术支持页可直接阅读、不被确认层阻断。
- 端口核对：对照绿联官方[《应用端口》](https://developer.ugnas.com/cn/doc/backend/application/app-port.html)，文档明确“Docker 应用暂不支持动态端口”，官方 Docker 应用示例使用固定 `port`。本应用 `is_docker_app: true`，因此使用固定 `port: 29090` + `open_type: tab`，不使用 `dynamic_port`；Docker Compose/UPK 映射符合该模式。
- 后端回归：`npm test` 24/24 通过（扩展了内置法律页测试，断言 build 13、新邮箱、`po_privacy_consent`、确认脚本策略版本、管理端/上传页的 `privacy-pending` 与脚本引用）；`node --check` 检查 `privacy-consent.js`、`admin.js`、`upload.js` 通过；修改后的 YAML 经 SnakeYAML 严格解析通过。
- 浏览器交互走查（本地源码服务，Edge）：全新来源打开 `/admin/` 只显示确认层，焦点位于“同意并继续”，服务端无 `/api/admin/status` 请求；点击“暂不同意”显示“无法继续”提示且仍无 API 请求；重新选择并同意后进入管理员登录页，服务端随后才出现 `/api/admin/status`，刷新后不再弹出。以另一来源打开上传页（无效测试令牌）：同意前无 `/api/upload/*` 请求，同意后才进入令牌校验并显示“二维码无效”。
- 镜像：`docker buildx build --platform linux/amd64` 与 `linux/arm64` 均基于最终源码构建 `nas-post-office:0.1.0.0013`，分别立即 `docker save` 到 `packaging/ugos/rootfs_{amd64,arm64}/images/nas-post-office-0.1.0.0013.tar`（避免同一 tag 覆盖导致两个架构导出同一镜像）。amd64 最终镜像加载后运行容器：`/healthz` 返回 200，管理员登录成功，`/api/admin/me` 返回 `authenticated=true`、`appBuild=0.1.0.0013`、`databaseEncrypted=true`；`/privacy`、`/support` 均含 build 13、新邮箱与 GitHub Issues 且不含旧 QQ 邮箱；`/admin/` 与上传页含 `privacy-pending` 和确认脚本引用；`/assets/privacy-consent.js` 返回 200 且含 `POLICY_VERSION='2026-12-25'`、`whenAccepted`。
- UPK：在 `debian:bookworm-slim` 容器内使用官方 Linux 版 `ugcli 1.1.0.31` 执行 `ugcli check --path /work`（**check passed**）与 `ugcli pack --arch all --build 13 --product-series all`，生成 amd64、arm64 两个 `nasync` UPK，以及对应 `.product.json`。
- 包元数据：双架构 `.product.json` 的 `version=0.1.0.0013`、`appId=com.personal.naspostoffice.app`、`productSeries=nasync`、`allowAddAccessPath=true`；`baseAccessInfo.portInfo.port="29090"`、`openType="tab"`，无动态端口字段。`privacyPolicyLink`、`licenceAgreementLink`、`sourceCodeLink`、`technicalSupportLink` 均写入正确 GitHub 地址；`appHelpManualLink`、`official`、`publisherLink` 指向对应公开页面；zh-CN/en-US 的 `author`、`publisher` 均为 `Javen Zou`。
- 产物：`amd64_nasync_com.personal.naspostoffice.app_0.1.0.0013.upk`（95,582,559 字节，SHA-256 `ff4b121086d3fbb1379c12e837f92d1771b92957113e2c22294f3759923e45db`）；`arm64_nasync_com.personal.naspostoffice.app_0.1.0.0013.upk`（95,207,670 字节，SHA-256 `9224c6381e2643e1868c838c1ae7dd96ec64c52ef8889a050daeeab9f2f3d0e1`）。均位于 `dist/upk/`，校验清单见 `dist/upk/SHA256SUMS.txt`。
- **仍未验证/仍需人工确认**：真实绿联 NAS 的 UPK 安装、启动、升级、卸载与设备签名/开发授权；正式 `app_id` 仍为测试占位，提交前必须确认并替换；开发者平台所需主体资料、年龄分级、SBOM（平台页面提及，若要求则补充）等外部材料。公开链接的在线可访问性在推送后核对。

## build 12 增量验证（2026-12-24）

- 版本范围：新增 `docs/HELP.md` 使用帮助并提交推送到 `JavenZou/nas-post-office`；`project.yaml` 的 `i18n.help` 指向 <https://github.com/JavenZou/nas-post-office/blob/main/docs/HELP.md>；`i18n.author`、`i18n.publisher` 改为 `Javen Zou`，`i18n.official`、`i18n.publisher_link` 均指向 <https://github.com/JavenZou>；内置隐私/技术支持页同步 build 12 版本说明与 Javen Zou 署名。界面主体、业务 API、数据库迁移与安装参数保持不变。
- 公开链接：帮助文档的 GitHub raw URL 已确认返回 HTTP 200，GitHub 仓库中的隐私政策、技术支持链接此前已确认返回 HTTP 200；项目仓库提交 `27ba439` 包含帮助文档与新署名配置。
- 后端回归：`npm test` 24/24 通过。
- 镜像：`docker buildx build --platform linux/amd64` 与 `linux/arm64` 均成功构建 `nas-post-office:0.1.0.0012`，并 `docker save` 导出到 `packaging/ugos/rootfs_{amd64,arm64}/images/nas-post-office-0.1.0.0012.tar`。
- 容器启动验证：加载 amd64 镜像并启动临时容器，`healthz` 返回 200；管理员登录成功；`/api/admin/me` 返回 `appBuild=0.1.0.0012`、`databaseEncrypted=true`；容器内 `base.css` 与 Logo 为原版界面资源，`/support`、`/privacy` 页面显示 build 12 版本说明和 `Javen Zou` 署名。
- UPK：在 `debian:bookworm-slim` 容器内使用官方 Linux 版 `ugcli 1.1.0.31` 执行 `ugcli check --path /work`（**check passed**）和 `ugcli pack --arch all --build 12 --product-series all`，生成 amd64/arm64 两个 `nasync` UPK。
- 包元数据：两个架构的 `.product.json` 均为 `version=0.1.0.0012`、`productSeries=nasync`、`allowAddAccessPath=true`；`privacyPolicyLink`、`technicalSupportLink`、`appHelpManualLink` 及 `official`、`publisherLink` 均准确写入 GitHub 地址；en-US 与 zh-CN 的 `author`、`publisher` 均为 `Javen Zou`。生成的 `config.json` 核对 `port=29090`、`openType=tab`。打包环境内目录权限 `0755`、普通文件 `0644`、`.check-app` 为 `0600`。
- 产物：`amd64_nasync_com.personal.naspostoffice.app_0.1.0.0012.upk`（95,579,003 字节，SHA-256 `2d4d505985ef6001ea51803b02a76690ba7f1e9e5b82812aa1b02ea97b25bbb6`）；`arm64_nasync_com.personal.naspostoffice.app_0.1.0.0012.upk`（95,203,524 字节，SHA-256 `81ad889048dd688bff9a6ffad8b34e88d3043dba9564801c5751669a6cd6217d`）。
- **仍未验证**：真实绿联 NAS 上的 UPK 安装、启动、升级、开发者签名/整机授权与安装后运行；完整基线条目见下方记录与 [packaging/ugos/README.md](../packaging/ugos/README.md)。

## build 11 增量验证（2026-12-24）

- 仓库：GitHub 登录名由 `Zou-Jia-Wen` 改为 `JavenZou`（显示名 `Javen Zou`）；新建公开项目仓库 <https://github.com/JavenZou/nas-post-office> 并推送当前项目源码与文档。
- 公开链接已确认可访问（仓库页、隐私政策、技术支持三个 URL 均返回 HTTP 200）：隐私政策 `https://github.com/JavenZou/nas-post-office/blob/main/docs/PRIVACY.md`，技术支持 `https://github.com/JavenZou/nas-post-office/blob/main/docs/SUPPORT.md`；两条写入 `project.yaml` 对应字段。
- 版本范围：界面、业务 API、数据库迁移与安装参数保持 build 9 稳定实现；仅调整公开合规链接及构建/帮助页版本说明至 build 11。
- 后端回归：`npm test` 24/24 通过。
- 镜像：`docker buildx build --platform linux/amd64` 与 `linux/arm64` 均成功构建 `nas-post-office:0.1.0.0011`，并 `docker save` 导出到 `packaging/ugos/rootfs_{amd64,arm64}/images/nas-post-office-0.1.0.0011.tar`。
- 容器启动验证：加载 amd64 镜像并启动临时容器，`healthz` 返回 200；管理员登录成功；`/api/admin/me` 返回 `appBuild=0.1.0.0011`、`databaseEncrypted=true`；容器内 `base.css` 仍为原版界面资源，`/support`、`/privacy` 页面显示 build 11 版本说明。
- UPK：在 `debian:bookworm-slim` 容器内使用官方 Linux 版 `ugcli 1.1.0.31` 执行 `ugcli check --path /work`（**check passed**）和 `ugcli pack --arch all --build 11 --product-series all`，生成 amd64/arm64 两个 `nasync` UPK。
- 包元数据：两个架构的 `.product.json` 均为 `version=0.1.0.0011`、`productSeries=nasync`、`allowAddAccessPath=true`，`privacyPolicyLink` 与 `technicalSupportLink` 均准确写入 `JavenZou/nas-post-office` 的 GitHub 链接；生成的 `config.json` 核对 `port=29090`、`openType=tab`。打包环境内目录权限 `0755`、普通文件 `0644`、`.check-app` 为 `0600`。
- 产物：`amd64_nasync_com.personal.naspostoffice.app_0.1.0.0011.upk`（95,579,603 字节，SHA-256 `7fa84b507ce077e503c88d643e2958c0737185e7d5066c9f5adcb18863cb81e6`）；`arm64_nasync_com.personal.naspostoffice.app_0.1.0.0011.upk`（95,202,410 字节，SHA-256 `c464c9a6f26b016c98d56113d1a939ccfff90378ce1806db2c15f4dd93a04c43`）。
- **仍未验证**：真实绿联 NAS 上的 UPK 安装、启动、升级、开发者签名/整机授权与安装后运行；完整基线条目见下方记录与 [packaging/ugos/README.md](../packaging/ugos/README.md)。

## build 10 增量验证（2026-12-24）

- 版本范围：保持 build 9 原版界面与功能不变；在 `packaging/ugos/project.yaml` 补充公开的隐私政策与技术支持 GitHub 链接，内置隐私/技术支持页版本说明同步为 build 10。
- 公开链接已通过 GitHub API 与网页请求确认返回 HTTP 200：隐私政策 `https://github.com/Zou-Jia-Wen/Zou-Jia-Wen/blob/main/portfolio/projects/nas-post-office/docs/PRIVACY.md`，技术支持 `https://github.com/Zou-Jia-Wen/Zou-Jia-Wen/blob/main/portfolio/projects/nas-post-office/docs/SUPPORT.md`。
- 后端回归：`npm test` 24/24 通过。
- 镜像：`docker buildx build --platform linux/amd64` 与 `linux/arm64` 均成功构建 `nas-post-office:0.1.0.0010`，并 `docker save` 导出到 `packaging/ugos/rootfs_{amd64,arm64}/images/nas-post-office-0.1.0.0010.tar`。
- 容器启动验证：加载 amd64 镜像并启动临时容器，`healthz` 返回 200；管理员登录成功；`/api/admin/me` 返回 `appBuild=0.1.0.0010`、`databaseEncrypted=true`；容器内 `base.css` 与 Logo 为原版界面资源，`/support`、`/privacy` 页面版本说明为 build 10。
- UPK：在 `debian:bookworm-slim` 容器内使用官方 Linux 版 `ugcli 1.1.0.31` 执行 `ugcli check --path /work`（**check passed**）和 `ugcli pack --arch all --build 10 --product-series all`，生成 amd64/arm64 两个 `nasync` UPK。
- 包元数据：两个架构的 `.product.json` 均为 `version=0.1.0.0010`、`productSeries=nasync`、`allowAddAccessPath=true`，`privacyPolicyLink` 与 `technicalSupportLink` 均准确写入上述 GitHub 链接；生成的 `config.json` 核对 `port=29090`、`openType=tab`。打包根目录内目录权限 `0755`、普通文件 `0644`、`.check-app` 为 `0600`。
- 产物：`amd64_nasync_com.personal.naspostoffice.app_0.1.0.0010.upk`（95,577,983 字节，SHA-256 `98af422915cc03a903615e63ac25840b9e254f237e0b487aa2746f2f859575e9`）；`arm64_nasync_com.personal.naspostoffice.app_0.1.0.0010.upk`（95,200,627 字节，SHA-256 `7ac6094114ae84a99410bb1b3bc378f604ae2c224ff50b1766e7b7db5bc68ccd`）。
- **仍未验证**：真实绿联 NAS 上的 UPK 安装、启动、升级、开发者签名/整机授权与安装后运行；完整基线条目见下方记录与 [packaging/ugos/README.md](../packaging/ugos/README.md)。

## 1. 自动化后端测试

命令：

```bash
npm test
```

结果：**24 项全部通过**。

| # | 用例 | 结果 | 覆盖点 |
|---|---|---|---|
| 1 | 管理员首次安装、登录、CSRF 与数据库 WAL | 通过 | 安装码/口令初始化、登录、未登录 401、缺 CSRF 403、WAL 模式、busy_timeout |
| 2 | 管理端设置校验、投递箱路径穿越防护与默认限制 | 通过 | 设置读写与范围校验、AI 开启被拒、`../`/绝对路径/盘符/隐藏目录/保留目录被拒、默认限制 |
| 3 | 符号链接逃逸授权目录被拒绝 | 通过 | Windows 目录联接指向共享根之外时拒绝创建投递箱，外部目录无写入 |
| 4 | 令牌只存哈希、二维码生成、信息接口与撤销 | 通过 | 令牌哈希、二维码 SVG/dataURL、信息接口、列表不泄露密钥、撤销后 410、TTL 越界拒绝 |
| 5 | 普通令牌上传：落盘 UUID、保留原始文件名、下载、回收站与恢复 | 通过 | 流式上传、UUID 文件名、原始名入库、SHA-256、管理端下载、修改分类/有效期、回收/恢复/永久删除、审计脱敏 |
| 6 | 一次性令牌：同一会话多文件，complete 后失效 | 通过 | 多文件同会话、完成即 used、再次访问/上传 410、状态显示 |
| 7 | multipart/form-data 流式上传 | 通过 | busboy 单文件解析、中文文件名、PDF MIME/分类 |
| 8 | 大小限制、黑名单、伪装可执行内容与空文件均被拒绝且不落盘 | 通过 | 413 提前拒绝、`.exe` 扩展名拦截、MZ 伪装 `.jpg` 按内容拦截、空文件、临时文件清理 |
| 9 | 按 IP 限流：失败也计数，超限返回 429 | 通过 | 每分钟 2 次时第 3 次 429、`Retry-After` |
| 10 | 5 个并发上传会话成功，SQLite 不锁死 | 通过 | 5 个独立令牌/会话同时上传、文件总数、总 used_bytes、会话 active_uploads 归零、busy_timeout |
| 11 | 文件到期移入回收站，回收站到期后物理删除 | 通过 | 到期回收、物理文件移动、purge_at 到期删除、投递箱非空时删除被拒、清空历史后可删除 |
| 12 | 令牌过期、一次性会话空闲失效与清理任务 | 通过 | 过期令牌 410 并落库 expired、空闲一次性会话结束并使令牌 used |
| 13 | 批量操作与统计、审计 | 通过 | 上传时间筛选、批量回收/彻底删除、统计归零、审计日志存在且无令牌密钥 |
| 14 | 修改管理员口令后旧会话失效，并需要重新登录 | 通过 | 当前口令校验、修改后会话失效、新口令登录、旧口令拒绝 |
| 15 | 应用重启后令牌、文件记录与管理员会话可恢复，清理任务继续工作 | 通过 | 关闭并重新打开同一数据库/共享目录、旧会话/文件/令牌仍在、重启后到期清理生效 |
| 16 | 平台网关 Host 自动转换为应用直连地址，显式公开地址优先 | 通过 | `publicPort=29090` 时请求 Host 为 `192.168.1.10:9999`/`192.168.1.10` 都生成 `http://192.168.1.10:29090`；设置 `public_base_url` 后优先使用设置值 |
| 17 | 可访问文件夹：列出多个共享根、浏览子目录并向额外授权目录上传 | 通过 | `/api/admin/storage/roots`、`/api/admin/storage/dirs`、拒绝 `../` 浏览、无效根 404、按根创建投递箱、上传/下载/回收/恢复正常 |
| 18 | v1 数据库自动迁移到多共享根结构，旧投递箱仍可上传 | 通过 | 仅存在 001 迁移/旧 mailboxes 记录时启动，自动增加 `root_id`，旧投递箱仍可上传 |
| 19 | 共享根列表隐藏整卷目录、按文件夹名去重并显示主文件夹真实名称 | 通过 | 主根与额外参数同名时只保留主根；`volume1` 被隐藏；主根显示名取自实际文件夹名 |
| 20 | 目录浏览跳过 `#` 开头的系统目录，且不能把它设为投递箱目标 | 通过 | `#recycle` 不出现在目录接口结果；创建 `#recycle` 目标的投递箱返回 400 |
| 21 | 已生成二维码可再次展示，旧随机密钥令牌提示无法恢复 | 通过 | 历史列表 `secretReplayable=true`；`GET /api/admin/tokens/:id/qrcode` 返回同一密钥的链接/二维码；审计 `token.reveal`；旧令牌返回 409 |
| 22 | 数据库已加密，管理员口令只存 scrypt 哈希，内部密钥不在数据库中 | 通过 | 数据库文件头不是明文 SQLite；`secrets.key` 含 `token_pepper/ip_hash_salt/audit_secret/db_key`；settings 表无内部密钥；数据库字节不含管理员口令或 token_pepper |
| 23 | 内置隐私政策与技术支持页面可访问，嵌入模式 CSP 正确 | 通过 | `/privacy`、`/support` 返回 200 且内容完整；默认 `X-Frame-Options: DENY` 与 `frame-ancestors 'none'`；`allowEmbed` 时移除 `X-Frame-Options` 并允许同主机/本机来源 |
| 24 | 旧版明文数据库升级为加密数据库时保留内部密钥与已有令牌 | 通过 | 直接构造 v2 明文库（含 token_pepper 和旧令牌），启动后数据库变为加密文件，密钥迁移到 `secrets.key`，旧令牌仍可打开上传页 |

运行环境的沙箱不允许 `node --test` 派生测试子进程，因此 `npm test` 直接执行 `node tests/api.test.js`（同一进程内使用 Node 内置 `node:test`），测试内容不变。

## 2. 浏览器界面验收（无头 Edge）

测试方式：Playwright Core 驱动本机 Edge 无头浏览器，访问真实启动的临时实例（独立数据目录/共享目录）。

### 2.1 主流程

| 步骤 | 结果 |
|---|---|
| 打开 `/admin/`，首次登录（管理员口令） | 通过 |
| 投递箱页：空状态、统计卡片、创建弹窗、创建后卡片 | 通过 |
| 创建投递箱（名称、共享文件夹、目标目录、默认限制） | 通过 |
| 共享文件夹下拉框列出主共享文件夹与额外授权文件夹，目录浏览器逐级进入并选择子目录 | 通过（无头浏览器，真实额外目录） |
| 共享根显示真实文件夹名，隐藏 `volume1` / `主共享文件夹` 泛化标签 | 通过（无头浏览器，仅显示“照片库”） |
| 目录浏览器跳过 `#recycle` 等 `#` 开头目录 | 通过（无头浏览器） |
| 生成二维码 → 关闭弹窗 → 历史列表点击“显示二维码”再次展示同一条链接 | 通过（无头浏览器，标题由“二维码已生成”变为“已生成的二维码”） |
| 打开内置 `/privacy` 与 `/support` 页面，检查标题、文案与页脚链接 | 通过（无头浏览器，无控制台错误） |
| 管理端侧栏出现“隐私政策”“技术支持”链接 | 通过（无头浏览器） |
| 进入二维码页，生成普通二维码，展示 QR 弹窗（链接、复制/下载/打印按钮、警告） | 通过 |
| 二维码弹窗关闭后历史列表出现记录 | 通过 |
| 文件页：两条已上传文件（图片/视频）的筛选、表格、分页 | 通过 |
| 设置页：表单分组、AI 禁用开关、运行环境、修改口令 | 通过 |
| 审计日志页：操作记录、详情、IP 摘要 | 通过 |
| 手机视口（390×844）打开上传页：首屏、选择文件、开始上传、进度、邮戳动画、成功页 | 通过 |
| 长辈模式：大字体、单主按钮；选择文件后大选择区收起，只保留“开始上传”主按钮 | 通过 |

### 2.2 交互流程

| 操作 | 结果 |
|---|---|
| 文件行内“编辑”：修改分类/有效期并保存 | 通过 |
| 文件行内“删除”：确认后移入回收站，活动列表减少 | 通过 |
| 回收站标签：文件可见，点击“恢复”后回到原投递箱 | 通过 |
| 多选文件 → 批量“移入回收站” | 通过 |
| 回收站全选 → 批量“彻底删除” | 通过 |
| 设置页修改并发数为 3 并保存，重新通过 API 读取确认已持久化 | 通过 |
| 二维码页生成一次性二维码、关闭弹窗、历史列表显示“一次性/未使用” | 通过 |
| 历史二维码撤销，状态变为“已撤销” | 通过 |
| 退出管理端，回到登录页 | 通过 |
| 一次性二维码手机流程：上传成功 → 显示自动结束倒计时 → 点击“完成投递” → 显示“一次性二维码已失效” → 刷新链接显示“二维码已使用” | 通过 |

控制台：

- 主流程无 JS 运行时错误、无 CSP 报错、无网络错误。
- 一次性二维码失效后的故意请求会返回 HTTP 410；浏览器控制台把该 410 记为一次 `Failed to load resource`。这是预期的业务状态，不是脚本错误。
- 页面无未捕获异常（`pageerror` 为空）。

### 2.3 验收截图

位于 `docs/screenshots/`：

| 截图 | 说明 |
|---|---|
| `admin-login.png` | 管理端登录页 |
| `admin-mailboxes-empty.png` | 投递箱空状态与统计 |
| `admin-mailbox-modal.png` | 新建投递箱弹窗 |
| `admin-mailbox-browser.png` | 创建投递箱时选择共享根与目录（旧版交互，保留） |
| `admin-mailbox-picker.png` | 点击“存放位置”展开授权共享文件夹、子目录与“新建子目录”入口（build 6 交互，后续保持） |
| `privacy-page.png` | 内置隐私政策页面（build 9） |
| `support-page.png` | 内置技术支持页面（build 9） |
| `admin-mailboxes.png` | 投递箱列表与卡片 |
| `admin-qr-modal.png` | 生成二维码弹窗（含链接、操作、警告） |
| `admin-tokens.png` | 二维码页与历史列表 |
| `admin-files.png` | 文件列表（筛选、表格、分页） |
| `admin-settings.png` | 设置页（完整长图） |
| `admin-audit.png` | 审计日志页 |
| `upload-mobile.png` | 手机上传首屏 |
| `upload-mobile-selected.png` | 手机选择文件后（单主按钮） |
| `upload-mobile-success.png` | 邮戳动画与成功页 |
| `upload-mobile-elder.png` | 长辈模式 |
| `upload-mobile-onetime-success.png` | 一次性二维码成功页（含自动结束提示） |
| `upload-mobile-onetime-done.png` | 一次性二维码投递结束页 |
| `upload-mobile-used-error.png` | 一次性二维码已使用错误页 |

## 3. Docker 自测

- 镜像：`nas-post-office:0.1.0.0009`（基础镜像 `node:24-bookworm-slim`，包含加密 SQLite 原生模块；本地 arm64 镜像约 96 MB）；构建后每版使用独立 tag，升级时不会与旧镜像混淆。
- 构建命令：`docker buildx build --platform linux/amd64 -t nas-post-office:0.1.0.0009 --load .`，退出码 0；arm64 同样构建。
- 容器：映射 `8080`，数据卷 `/app/data`，共享卷 `/shared`，`POSTOFFICE_ADMIN_PASSWORD` 初始化管理员。
- 验证结果：
  - `/healthz` 返回 `{ "ok": true, "version": "0.1.0" }`。
  - 管理员登录 200。
  - 创建投递箱 `Family/Uploads`、生成普通令牌、上传 5000 字节 JPEG：HTTP 201。
  - `docker exec` 查看 `/shared/Family/Uploads`：文件名为 `<fileId>.jpg`，大小 5000，权限 `0600`。
  - `docker exec` 查看 `/app/data`：存在 `postoffice.db`、`postoffice.db-wal`、`postoffice.db-shm`。
  - 文件列表接口返回 1 条。
- 测试结束后已删除测试容器与临时卷。
- build 3 额外验证：以 `POSTOFFICE_EXTRA_ROOTS_DIR=/ugapp-shared`、`POSTOFFICE_PUBLIC_PORT=29090` 启动容器并挂载额外目录，创建 `/ugapp-shared/Photos/2026/Trip` 后，`/api/admin/storage/roots` 返回 `primary` 与 `extra:Photos`，目录接口返回 `2026`；对 `extra:Photos` 的投递箱上传 3000 字节 JPEG 成功，文件落在额外挂载卷；生成二维码链接的 origin 为 `http://127.0.0.1:29090`（而不是管理端实际访问的测试端口 18084），验证了平台网关地址不会进入二维码。
- build 6 额外验证：镜像 tag 为 `nas-post-office:0.1.0.0006`，以 `POSTOFFICE_PRIMARY_ROOT_LABEL=/volume1/照片库`、`POSTOFFICE_EXTRA_ROOT_1=/volume1/照片库`、`POSTOFFICE_EXTRA_ROOT_2=/volume1` 启动；`/api/admin/storage/roots` 只返回 `primary:照片库`（同名额外根去重、`volume1` 隐藏）。
- build 7 额外验证：镜像 tag 为 `nas-post-office:0.1.0.0007`，容器内生成令牌后调用 `GET /api/admin/tokens/:id/qrcode` 返回同一密钥链接；在 `/shared` 创建 `#recycle` 后目录接口只返回 `Family`；`runtime.appBuild` 为 `0.1.0.0007`。
- build 8 额外验证：镜像 tag 为 `nas-post-office:0.1.0.0008`，使用 `node:24-bookworm-slim` 与内置加密 SQLite 模块；容器内数据库文件头不是明文 SQLite，`secrets.key` 存在且包含四类密钥，`/api/admin/me` 返回 `databaseEncrypted=true` 和 `appBuild=0.1.0.0008`；以 `POSTOFFICE_ALLOW_EMBED=1` 启动后 `/privacy` 可访问、`X-Frame-Options` 为空且 CSP 允许同主机嵌入；再次展示二维码返回同一密钥链接。
- build 9 真实 NAS 反馈验证：Docker 应用使用 `open_type: inner` 时，UGOS 桌面窗口显示的是 UGOS 桌面本身，而不是“NAS 小邮局”页面；原因是官方 Docker 应用目录规范只允许 `icon.png` 与 `docker-compose.yaml`，无法提供原生应用的 `www` 前端目录。build 9 已恢复 `open_type: tab` 并移除 UPK 的 `POSTOFFICE_ALLOW_EMBED=1`；容器内数据库加密、`/privacy`/`/support` 页面和二维码再次展示仍正常。要真正内置窗口需要另行制作原生应用版本。
- build 9 容器验证：镜像 `nas-post-office:0.1.0.0009` 启动后 `appBuild=0.1.0.0009`、`databaseEncrypted=true`，数据库文件非明文、`secrets.key` 存在；`/privacy` 与 `/support` 正常，默认 `X-Frame-Options: DENY` 且 `frame-ancestors 'none'`；UPK 元数据 `openType=tab`。
- 无头浏览器验证（UI）：点击“存放位置”可展开授权共享文件夹下拉框和子目录列表，可逐级进入并“选择当前目录”；输入新子目录名点击“在此新建”后保存，服务器自动创建该子目录。

### 3.1 UPK 打包自测

- 使用官方 `ugcli 1.1.0.31`（Linux 版，运行在 `debian:bookworm-slim` 容器内）对 `packaging/ugos` 工程执行检查与打包。
- `ugcli check --path packaging/ugos`：**check passed**。
- `ugcli pack --arch all --build 9 --product-series all`：成功生成：
  - `amd64_nasync_com.personal.naspostoffice.app_0.1.0.0009.upk`（约 95.6 MB）
  - `arm64_nasync_com.personal.naspostoffice.app_0.1.0.0009.upk`（约 95.2 MB）
- 生成元数据中 `i18n.en-US` 与 `i18n.zh-CN` 的 `author`、`publisher` 均为 `邹佳文`；`allowAddAccessPath=true`。
- 镜像 tar 分别由 `docker buildx build --platform linux/amd64/linux/arm64` 构建并 `docker save` 导出；镜像 tag 与 compose 中 `nas-post-office:0.1.0.0009` 一致。
- 已检查生成的 `config.json`：`appId=com.personal.naspostoffice.app`、`version=0.1.0.0009`、`arch=amd64/arm64`、`port=29090`、`openType=tab`、`allowAddAccessPath=true`；安装参数包含 `EXTRA_DIR_1`–`EXTRA_DIR_4`（单路径、可选、`changeable=true`）和 `PUBLIC_BASE_URL`（可选）；compose 模板使用 `POSTOFFICE_PRIMARY_ROOT_LABEL` 传递主文件夹显示名，未设置 `POSTOFFICE_ALLOW_EMBED`；依赖 `com.ugreen.docker >= 1.7.0.0000`。
- 产物已复制到 `dist/upk/` 并生成 SHA-256 清单。
- **未做**：真实绿联 NAS 上的 UPK 安装、开发者签名/整机授权、安装后运行、升级测试。安装步骤见 [packaging/ugos/README.md](../packaging/ugos/README.md)。

## 4. 非功能项验证

| PRD 项 | 结果 | 说明 |
|---|---|---|
| 局域网上传页首屏 < 1s | 未在 NAS 实测 | 本地页面为纯静态资源、无外部依赖；需在目标 NAS/手机上实测 |
| 100MB 文件上传成功、进度准确 | 部分验证 | 本机回环 API 流式上传 100 MB（104,857,600 字节）成功，耗时约 555ms（180 MB/s，仅功能验证）；前端使用 XHR `upload.progress`，达到 100% 后显示“正在校验并保存…”；真实手机/NAS 进度准确性待真机验证 |
| 至少 5 个并发上传会话，SQLite 不锁死 | 通过 | 自动化测试 5 个独立令牌/会话并发上传成功；另有 5 个并发请求的同会话能力（前端默认并发 2） |
| 后台清理任务不影响上传 | 部分验证 | 清理与上传使用同一存储互斥锁和 SQLite 事务；重启/到期清理测试通过；未做高负载下长时间压力测试 |
| 微信内置浏览器可完成上传 | 未验证 | 需真机；使用标准 XHR + Cookie，无 Service Worker；见平台待确认清单 |
| 长辈模式四步完成 | 通过（无头手机视口） | 打开 → 选文件 → 开始上传 → 成功页；长辈模式大字体、单主按钮 |
| 磁盘达到配额拒绝新上传并提示管理员 | 通过（代码/测试覆盖部分） | 全局配额检查返回 507；测试覆盖了单文件/令牌限制与配额逻辑；未在真实磁盘满时实测 |
| 异常重启后令牌、文件记录、清理任务恢复 | 通过 | 重启测试覆盖令牌、文件、管理员会话与清理；staging 恢复逻辑已实现但未通过真实崩溃注入单独验证 |

## 5. PRD P0 验收对照

| # | 验收项 | 结果 | 说明 |
|---|---|---|---|
| 1 | 管理员创建投递箱并绑定授权目录，生成普通二维码和一次性二维码 | 通过 | API + 浏览器测试均覆盖 |
| 2 | 手机扫码打开上传页，无需登录，上传图片/视频/文档成功 | 通过（本地浏览器/API） | 图片、视频（MP4 魔数）、PDF 文档；真机扫码待验证 |
| 3 | 一次性二维码首次成功上传会话结束后失效，再次访问提示失效 | 通过 | API 测试 + 手机视口 UI 流程 |
| 4 | 普通二维码 TTL 到期失效，管理员可手动撤销 | 通过 | 过期测试（改写时间）+ 撤销测试/UI |
| 5 | 超大小、黑名单类型、超限流被拒绝，提示明确 | 通过 | 413/415/429 及错误码/中文文案 |
| 6 | 文件落在绑定目录，名称为 UUID，原始名可在管理端查看 | 通过 | 自动化测试 + Docker 容器内验证 |
| 7 | 上传完成显示邮戳动画，不阻塞成功页 | 通过（实现+截图） | CSS 动画与成功页并行显示；无脚本阻塞 |
| 8 | 文件到期自动移入回收站，7 天后删除 | 通过 | 通过改写时间模拟到期/到期物理删除；默认 7 天可配 |
| 9 | 数据库放应用安装目录，WAL 开启，并发上传无锁死 | 通过 | 数据目录/共享目录分离；WAL、busy_timeout、并发测试 |
| 10 | 上传接口不能写入授权目录之外，路径穿越测试通过 | 通过 | `..`、绝对路径、隐藏目录、Windows 目录联接逃逸测试 |
| 11 | 管理端鉴权有效，上传页无管理权限 | 通过 | 未登录 401、缺 CSRF 403、上传端无管理员接口权限 |
| 12 | 绿联 Docker 自测通过，UPK 打包可安装 | **部分** | Docker 构建/容器上传自测通过；amd64/arm64 UPK 已用官方 ugcli 校验并生成；**尚未在真实绿联 NAS 上安装**（需设备签名/开发授权） |

## 6. P1 / P2 状态

### P1

| 项 | 状态 |
|---|---|
| 上传完成邮戳动画精细化 | 已实现基础动画与视觉；无 Lottie/AE 级精细动画 |
| 二维码状态展示 | 已实现（未使用/使用中/已使用/已过期/已撤销） |
| 文件列表缩略图（图片/视频首帧） | 未实现 |
| 按 EXIF 时间/设备、文件名关键词本地规则分类 | 部分：已实现按 MIME/扩展名分类为图片/视频/文档/其他；EXIF/关键词规则未实现 |
| 上传会话断点续传/分片上传 | 未实现 |
| 回收站手动恢复 | 已实现 |
| 管理端简单统计 | 已实现（今日上传、有效文件、回收站数量、活跃投递箱、活跃令牌、已用空间/配额） |
| 审计日志导出 | 未实现 |

### P2

| 项 | 状态 |
|---|---|
| 云端 AI 分类 | 未实现；默认关闭，管理端禁用，服务端拒绝开启 |
| 文件夹上传 | 未实现 |
| 多管理员 | 未实现 |
| WebDAV/同步集成 | 未实现 |
| ClamAV 可选集成 | 未实现 |

## 7. 未验证项与风险

1. UGOS Pro 实机授权目录、`UGAPP_SHARED_DIR` 多路径/权限重置行为。
2. 真实 NAS 上的 UPK 安装、启动、升级、应用中心审核（打包与 ugcli 校验已完成）。
3. 微信内置浏览器、iOS Safari、Android Chrome 真机大文件上传与进度。
4. 真实反向代理后的 HTTPS、`TRUST_PROXY`、客户端 IP 限流、超时/请求缓冲配置。
5. NAS 磁盘性能下的首屏时间与上传速度；真实磁盘满时的行为。
6. 高负载下长时间清理任务与上传并发稳定性（仅有针对性测试，没有长时间压力测试）。
7. 真实崩溃注入后的 staging 恢复（逻辑已实现，重启恢复仅覆盖正常关闭场景）。
8. 真实图片/视频缩略图、EXIF、超长文件名、特殊 Unicode 文件名的系统级兼容。

## 8. 复现方式

```bash
npm test
```

浏览器验收脚本（Playwright Core + 本机 Edge）在本次交付时作为临时脚本运行，依赖不在 `package.json` 中；如需复现，可安装 `playwright-core` 并让脚本使用本机 Edge 可执行文件。`docs/screenshots/` 中保留了本次验收截图。
