# UGOS Pro / UPK 打包产物与安装说明

本目录是 NAS 小邮局 的 UGOS Pro Docker 应用打包工程；当前 build 14 的测试安装包已复制到仓库根目录的 `dist/upk/`。

## 1. 产物

| 文件 | 架构 | 大小 | 适用 |
|---|---|---|---|
| `dist/upk/amd64_nasync_com.personal.naspostoffice.app_0.1.0.0014.upk` | amd64 | 约 95.6 MB | Intel/AMD x86_64 NAS（大多数绿联 NAS） |
| `dist/upk/arm64_nasync_com.personal.naspostoffice.app_0.1.0.0014.upk` | arm64 | 约 95.2 MB | ARM64 NAS |
| `dist/upk/SHA256SUMS.txt` | — | — | 当前 build 14 与保留的历史 UPK 的 SHA-256 |

- 应用 ID（测试占位）：`com.personal.naspostoffice.app`
- 版本：`0.1.0.0014`（`version: 0.1.0` + `--build 14`）；镜像 tag 为 `nas-post-office:0.1.0.0014`
- build 14 更新（界面重设计）：按 GPT 的 Modern Postal Utility 提案重构 tokens 与界面，包括管理端浅色侧栏、登录页、投递箱卡片、手机上传页与隐私确认层的信任文案；业务 API、数据库和固定端口不变。
- build 13 更新（合规与端口复核）：按绿联官方要求补齐 `license_agreement_link`（[docs/LICENSE.md](../../docs/LICENSE.md)）与 `source_code_link`（项目仓库）；隐私政策、技术支持页面完善邮箱与 GitHub Issues 渠道，文档与内置页面同步；管理端和上传页新增首次使用隐私政策确认，用户主动同意前不初始化核心流程；对照官方文档确认 Docker 应用不支持 `dynamic_port`，继续使用固定端口 `29090` + `open_type: tab`。
- build 12 更新：新增公开使用帮助 `docs/HELP.md` 并配置到 `i18n.help`；`i18n.author` 与 `i18n.publisher` 改为 `Javen Zou`，`i18n.official` 与 `i18n.publisher_link` 指向 <https://github.com/JavenZou>；界面主体与功能不变。
- build 11 更新：GitHub 账号登录名改为 `JavenZou`，项目迁入独立公开仓库 <https://github.com/JavenZou/nas-post-office>；`project.yaml` 的隐私政策、技术支持链接改为该项目仓库 `docs/` 下文档；界面与功能保持不变。
- build 10 更新：保持 build 9 的原版界面与功能不变；在 `project.yaml` 补齐公开的隐私政策与技术支持 GitHub 链接，内置帮助页版本说明同步为 build 10。
- 应用中心字段 `privacy_policy_link`：<https://github.com/JavenZou/nas-post-office/blob/main/docs/PRIVACY.md>；`technical_support_link`：<https://github.com/JavenZou/nas-post-office/blob/main/docs/SUPPORT.md>；`i18n.help`：<https://github.com/JavenZou/nas-post-office/blob/main/docs/HELP.md>；`license_agreement_link`：<https://github.com/JavenZou/nas-post-office/blob/main/docs/LICENSE.md>；`source_code_link`：<https://github.com/JavenZou/nas-post-office>。
- 开发者/发布者：`Javen Zou`（`author`、`publisher` 字段）；`official`、`publisher_link` 均为 <https://github.com/JavenZou>。
- 产品线：`nasync`（NAS）
- 最低固件/依赖：UGOS Pro `1.13.0.0000`、Docker 套件 `1.7.0.0000`
- 打开方式：`tab`（浏览器新标签页），固定访问端口 **29090**。官方文档说明 Docker 应用暂不支持 `dynamic_port`，官方 Docker 应用示例也使用固定 `port`，因此不使用动态端口。Docker 应用不能使用 `inner`：官方 Docker 目录规范不允许 `www` 前端目录，设置 inner 后 UGOS 桌面窗口会显示桌面本身而不是应用；要真正内置窗口需另行制作原生应用
- 支持架构：`amd64`、`arm64`

> **重要**：这是开发/自测包，不是应用中心正式上架包。测试安装需要 NAS 开启应用开发授权并放置 `ugdev.sig`（见下文）；`app_id` 仍是占位 ID，正式提交前需要确认并使用正式应用 ID（上架后不可修改）。隐私政策、技术支持、使用帮助、许可协议与源码公开链接均已配置；正式上架仍需准备平台要求的主体与审核材料，并完成真机验证。

## 2. NAS 安装前置：设备签名/开发授权

按绿联官方 `ugcli` 文档的测试安装流程：

1. 准备绿联 NAS，升级到较新的 UGOS Pro 系统，并确认已安装 Docker 套件。
2. 登录绿联开发者中心，打开「设备签名申请」，提交：
   - 设备管理员名称
   - 设备序列号
   - 设备**内置网卡 1** 的 MAC 地址（控制面板 > 关于本机）
3. 申请通过后下载授权文件，重命名为 `ugdev.sig`，直接放到设备管理员用户的**个人文件夹根目录**：
   ```text
   个人文件夹/ugdev.sig
   ```
   不要额外创建子目录。
4. UGOS Pro `1.16.0.0000` 及以上：打开 **应用中心 > 设置 > 应用开发设置**，点击「授权」完成整机授权。
5. 在 NAS 的 **应用中心 > 手动安装** 中选择与当前 NAS 架构和产品线匹配的 `.upk`。

官方文档：

- [ugcli 使用指南](https://developer.ugnas.com/doc/tools/ugcli.html#如何安装测试打包生成的upk包)
- [project.yaml 配置说明](https://developer.ugnas.com/doc/tools/project-yaml.html)
- [打包 Docker 应用](https://developer.ugnas.com/doc/backend/quick-start/develop-docker-app.html)

如果没有设备签名/开发者授权，手动安装第三方 UPK 可能被系统拒绝；这是 UGOS Pro 的平台限制，不是安装包本身的问题。

## 3. 安装时需要填写

安装界面有两个必填参数和若干可选参数：

| 参数 | 必填 | 说明 |
|---|---|---|
| 文件接收目录（共享文件夹） | 是 | 主共享文件夹。应用会把容器内 `/shared` 挂载到这个目录；投递箱只能绑定其下的子目录。建议只选一个文件夹，不要选整个存储空间。 |
| 管理员口令 | 是 | 至少 8 位。首次启动时写入应用数据库，用于登录管理端；安装后可以在管理端“设置”中修改。 |
| 额外可访问文件夹 1–4 | 否 | 最多可再选 4 个共享文件夹，创建投递箱时可作为“共享文件夹”选择。已设置为安装后允许修改（`changeable: true`）；如果应用配置页不允许改，则需要重新安装并重新选择。 |
| 二维码上传地址 | 否 | 例如 `http://<NAS局域网IP>:29090` 或 `https://nas.example.com`。留空时自动推断直连地址；如果手机扫码仍被平台网关拦截，请在这里或管理端“设置”中填写。 |

## 4. 安装后访问

- 应用中心入口（`open_type: tab`，浏览器新标签页打开）：通常为 `http://<NAS IP>:29090/`，会跳到管理端。
- 直接访问管理端：`http://<NAS IP>:29090/admin/`
- 使用安装时设置的管理员口令登录。
- **确认升级生效**：进入“设置 → 运行环境”，确认 `UPK 构建` 显示为 `0.1.0.0014`，并确认“数据库加密”为已启用。如果仍显示旧构建或没有该行，说明运行的是旧镜像/旧安装包。
- **数据库与密钥**：build 8 起数据库使用加密 SQLite；旧版明文数据库首次启动时自动迁移。请同时备份应用数据目录的 `postoffice.db` 与 `secrets.key`；丢失 `secrets.key` 将无法打开数据库。升级后不要直接降级回旧版本。
- **内置隐私/技术支持页面**：`/privacy` 与 `/support` 无需登录即可访问；管理端侧栏和上传页页脚也提供入口。`project.yaml` 已配置公开的 `privacy_policy_link`、`technical_support_link`、`license_agreement_link` 与 `source_code_link`，公开页面可在 GitHub 直接查阅。
- 上传者扫码地址由管理端生成二维码。测试包已设置 `POSTOFFICE_PUBLIC_PORT=29090` / `POSTOFFICE_PUBLIC_SCHEME=http`：未填写“上传链接主机地址”时，二维码会自动使用**当前请求主机名 + 直连端口 29090**，不再复用绿联云 App 的网关入口地址。
- 如果平台入口的主机名本身也不能通过 29090 直连，二维码仍会被拦截；此时请在安装/配置参数中填写 `PUBLIC_BASE_URL`，或到 **设置 → 上传链接主机地址** 改成手机可达的地址（例如 `http://<NAS局域网IP>:29090` 或 `https://nas.example.com`），保存后重新生成二维码。
- 生成的二维码会保存在历史记录中，可点击“显示二维码”再次展示、复制、下载或打印；build 7 之前生成的旧令牌无法恢复，需要撤销后重新生成。
- 如果管理端是通过 127.0.0.1 或仅 NAS 本机可达的地址打开的，同样请改为 NAS 局域网 IP 或域名。
- 如需 HTTPS，请在 NAS 反向代理后使用（注意关闭请求缓冲、调大超时，并将 `TRUST_PROXY=1` 加入 compose 环境；当前测试包默认不适合直接公网暴露）。

### 新增可访问文件夹

本测试包提供两种增加共享根的方式：

**方式 A（推荐）：安装/配置参数 `EXTRA_DIR_1`–`EXTRA_DIR_4`**

1. 在安装界面或应用详情页的“配置”中，填写“额外可访问文件夹 1–4”（可选）。
2. 应用把每个文件夹挂载到容器的 `/ugapp-shared/extra-1`–`extra-4`，并用原文件夹名作为显示名。
3. 回到小邮局管理端，新建/编辑投递箱时，“共享文件夹”下拉框会列出主共享文件夹（显示为安装时选择的实际文件夹名）和这些额外文件夹；`volume1` 这类整卷目录不会显示，同名文件夹只保留一个。
4. 这些参数已设置 `changeable: true`，但能否在应用安装后直接修改取决于 UGOS 对 Docker 路径参数的支持；如果配置页不能修改，请备份后重新安装并选择文件夹（`data` 与共享文件夹中的文件不会因重装自动删除）。

**方式 B：平台“可访问文件夹”授权**

本测试包的 `project.yaml` 也设置了 `allow_add_access_path: true`：

1. 在绿联云/应用中心打开本应用的设置或详情页，找到“可访问文件夹/访问路径”一类的入口，点击添加，选择个人文件夹或共享文件夹。
2. 平台会将该应用的授权目录放到应用安装目录的 `shared/` 下；测试包把 `./shared` 挂载到容器的 `/ugapp-shared`。
3. 如果刚添加后没有出现，请先重启应用，再重新打开投递箱窗口。

新增/删除额外文件夹后，应用会在每次打开投递箱窗口时重新扫描，不需要修改数据库。若文件夹显示为“不可用”，说明容器当前读不到该目录；请把 NAS 型号、UGOS 版本与截图反馈给开发。

> 关于“可访问文件夹只能新增、不能删除”：这些路径控件由 UGOS 根据 `parameters` 自动生成，应用无法修改平台的增删按钮。本包的 `EXTRA_DIR_1`–`EXTRA_DIR_4` 已设置为可选且安装后允许修改；如果配置页提供清空/删除按钮，清空对应路径后保存并重启即可。如果当前 UGOS 版本只显示添加、没有删除/清空按钮，这是平台控件限制，需要在重新安装时将对应项留空，或向平台反馈。不要把参数改成 `multi: true` 来试图获得删除按钮：实测会让 compose 生成无效的路径映射。

### 目录浏览器

创建/编辑投递箱时，点击“存放位置”：

- 展开后顶部是“共享文件夹”下拉框，列出主共享文件夹（显示真实文件夹名）与额外可访问文件夹；`volume1` 等整卷目录会被隐藏，同名文件夹只保留一个；
- 可逐级进入子目录，面包屑可返回上级；`#recycle` 等以 `#` 开头的系统目录会被跳过；
- 点“选择当前目录”直接填入目标子目录；
- 在当前目录下方输入“新建子目录名称”后点“在此新建”，保存投递箱时会自动创建该子目录；
- 新子目录和已有子目录一样用于存放扫码上传的文件；根目录本身不能直接作为投递箱目标。

持久化位置：

```text
应用安装目录/data/                 # SQLite 数据库（postoffice.db 及 WAL/SHM），由 ./data 挂载到容器 /app/data
应用安装目录/shared/               # 平台维护的可访问文件夹入口，由 ./shared 挂载到容器 /ugapp-shared
<安装时选择的共享文件夹>/             # 主共享文件夹：投递箱文件与 .postoffice/{tmp,recycle}
<额外可访问文件夹>/                  # 额外共享根：投递箱文件
```

应用不会删除共享文件夹本身；卸载/重装前请自行备份 `data` 与共享目录中的文件。

## 5. 端口冲突

按官方文档，Docker 应用暂不支持 `dynamic_port`，所以当前固定使用宿主机 `29090` → 容器 `8080`，由 `open_type: tab` 直接打开。如果 NAS 上 29090 已被占用，需要同时修改：

- `project.yaml` 中的 `port: 29090`
- `rootfs_common/docker-compose.yaml` 中的 `ports: - "新端口:8080"`
- `rootfs_common/docker-compose.yaml` 中 `POSTOFFICE_PUBLIC_PORT=29090` 改为新端口

然后重新构建/打包（见 [重新打包](#6-重新打包)），并递增构建号。

## 6. 重新打包

工程结构：

```text
packaging/ugos/
├── project.yaml
├── rootfs_common/
│   ├── icon.png
│   └── docker-compose.yaml
├── rootfs_amd64/images/nas-post-office-0.1.0.0014.tar
└── rootfs_arm64/images/nas-post-office-0.1.0.0014.tar
```

依赖工具：官方 [ugcli](https://developer.ugnas.com/doc/tools/ugcli.html)（本仓库开发时使用 v1.1.0.31）、Docker Buildx。

```bash
# 1) 构建并导出镜像（容器内镜像 tag 必须与 compose 一致）
docker buildx build --platform linux/amd64 -t nas-post-office:0.1.0.0014 --load .
docker save -o packaging/ugos/rootfs_amd64/images/nas-post-office-0.1.0.0014.tar nas-post-office:0.1.0.0014

docker buildx build --platform linux/arm64 -t nas-post-office:0.1.0.0014 --load .
docker save -o packaging/ugos/rootfs_arm64/images/nas-post-office-0.1.0.0014.tar nas-post-office:0.1.0.0014

# 2) 校验并打包（建议在 Linux 上运行 ugcli，以保留 Unix 权限）
ugcli check --path packaging/ugos
ugcli pack --arch all --build 14 --product-series all   # 同一 0.1.0 版本下构建号必须递增（当前已到 14）

# 3) 输出
# packaging/ugos/build_dir/pkgs/upk/
```

本次打包使用 Linux 版 `ugcli 1.1.0.31` 在 `debian:bookworm-slim` 容器中执行，避免 Windows 文件系统丢失 Unix 权限：`/work` 内目录设为 `0755`、普通文件设为 `0644`，`ugcli check --path /work` 返回 `check passed`。`ugcli` 生成 `.upk` 时还会生成同名 `.product.json` 元数据文件。打包暂存目录不再保留旧版镜像 tar；`dist/upk/` 中保留的 build 9、build 11、build 12 安装包仅作历史对照。

## 7. 测试验收建议

- [ ] 在目标 NAS 上完成 `ugdev.sig` 和设备授权。
- [ ] 用与 NAS 架构匹配的 UPK 手动安装，填写主共享文件夹、管理员口令，并按需填写额外可访问文件夹和二维码上传地址。
- [ ] 打开 `http://<NAS IP>:29090/admin/`，用管理员口令登录；到“设置 → 运行环境”确认 `UPK 构建` 为 `0.1.0.0014`。
- [ ] 创建投递箱：点击“存放位置”确认能看到共享文件夹和子目录，生成普通二维码。
- [ ] 手机扫码上传图片/视频/文档，确认进度、成功页、文件出现在共享文件夹。
- [ ] 测试一次性二维码：成功后完成/自动结束，再次扫码应提示已使用。
- [ ] 测试超限大小、黑名单文件、限流提示。
- [ ] 应用中心停止/启动应用后确认数据仍在。
- [ ] 检查 `应用安装目录/data/postoffice.db` 与共享目录下的 `.postoffice/recycle`。
