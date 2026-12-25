# 部署说明

适用范围：v0.1.0 的 Docker 自测部署，以及绿联 UGOS Pro / UPK 的目录与网络准备。UPK 打包工程与 amd64/arm64 测试包已生成，见 [packaging/ugos/README.md](../packaging/ugos/README.md)；真机安装与平台配置仍待验证。

## 1. 前置条件

- 一台可运行 Docker 的 NAS 或开发机（Docker 24+ / Compose v2）。
- 一个准备授权给“小邮局”的共享目录，例如 `/volume1/家庭共享`。**建议只挂载这个目录，不要挂载整个 NAS。**
- 该目录对容器进程可写。
- 如果使用 HTTPS 反向代理，准备一个域名和证书（或 NAS 自带反向代理）。
- 手机与 NAS 网络互通（局域网或经反向代理/公网访问）。

## 2. 目录授权

Docker Compose 把宿主机目录挂载到容器 `/shared`，并可选地把额外授权目录集合挂载到 `/ugapp-shared`：

```yaml
volumes:
  - ${POSTOFFICE_HOST_SHARED_DIR:-./shared}:/shared
  - ${POSTOFFICE_HOST_EXTRA_ROOTS_DIR:-./extra-roots}:/ugapp-shared
environment:
  POSTOFFICE_PRIMARY_ROOT_LABEL: ${POSTOFFICE_PRIMARY_ROOT_LABEL:-}
  POSTOFFICE_EXTRA_ROOTS_DIR: /ugapp-shared
  POSTOFFICE_PUBLIC_PORT: ${POSTOFFICE_PUBLIC_PORT:-}
  POSTOFFICE_PUBLIC_SCHEME: ${POSTOFFICE_PUBLIC_SCHEME:-}
```

- 主共享文件夹：`/shared`，即安装/配置时选定的那一个文件夹；界面显示名取自 `POSTOFFICE_PRIMARY_ROOT_LABEL` 的最后一段文件夹名，不再显示“主共享文件夹”。
- 共享根列表会隐藏 `volume1`、`volume2` 这类整卷目录，并按显示名去重（主根优先），避免用户误选整个存储空间。
- 额外可访问文件夹：`/ugapp-shared` 下的每个子文件夹会作为一个可选的共享根。UPK 中有两种来源：安装/配置参数 `EXTRA_DIR_1`–`EXTRA_DIR_4` 挂到 `/ugapp-shared/extra-n`（显示名取原文件夹名），以及平台应用设置中新增的“可访问文件夹”授权入口 `./shared`。
- 创建/编辑投递箱时点击“存放位置”，会展开共享文件夹下拉框与子目录列表；可逐级查看并选择，也可以输入新的子目录名（保存时创建）。

在应用内创建投递箱时填写的是**相对于所选共享根的子目录**，例如：

```text
Family/Uploads
Work/Inbox
Events/2026-周末聚会
```

规则：

- 拒绝 `..`、绝对路径、盘符、连续斜杠、空段、隐藏目录（以 `.` 开头）、`.postoffice` 保留目录。
- 目标目录会逐段安全创建，并对每个已存在的目录检查真实路径（包括符号链接 / Windows 目录联接）；任何指向所选共享根之外的链接都会被拒绝。
- 应用不会写入所选共享根之外的共享路径。`/app/data`（数据库）与共享文件分离；投递箱和文件记录都保存所属共享根的 `root_id`。
- 额外共享根如果不可读（平台尚未挂载/链接断开）会在管理端显示“不可用”；不能用于新建投递箱，已绑定的投递箱上传会提示共享文件夹不可用。
- 应用不会删除共享目录中的文件夹，只删除自己创建的文件；删除投递箱时也不会删除对应的共享文件夹，避免误删用户其他内容。

投递箱绑定的子目录只需授予应用进程读写权限。容器默认以 root 运行以兼容 NAS 共享目录；如果希望降权，可在 Compose 中设置 `user: "UID:GID"`，并确保：

- `/app/data`（宿主机 `./data` 或具名卷）对该 UID 可写；
- 宿主机共享目录及其将被用于收件箱的子目录对该 UID 可写；
- 共享目录的 ACL 与 NAS 上需要直接浏览失败文件的 SMB/文件管理账号兼容。

> 说明：当前文件以 `0600` 权限落盘，目录以 `0750`/`0700` 创建。通过管理端下载不受影响；如果希望 NAS 的其他账号直接通过共享文件夹浏览文件，请以合适的运行用户/目录 ACL 部署，或后续版本提供权限配置。

## 3. Docker Compose 启动

```bash
cp .env.example .env
# 编辑 .env
#   POSTOFFICE_HOST_SHARED_DIR=/volume1/家庭共享
#   POSTOFFICE_PORT=8080
docker compose up -d --build
docker compose logs -f postoffice
```

首次初始化（二选一）：

1. **安装码初始化**：不设置 `POSTOFFICE_ADMIN_PASSWORD`，启动日志会打印随机安装码；打开 `/admin/` 输入安装码并设置管理员口令。安装码只对本次进程启动有效。
2. **环境变量初始化**：在 `.env` 中设置 `POSTOFFICE_ADMIN_PASSWORD`（至少 8 位），首次启动直接创建管理员。初始化完成后可移除该变量；之后改口令请在管理端“设置”页操作。

访问：

- 管理端：`http://<NAS IP>:<端口>/admin/`
- 健康检查：`http://<NAS IP>:<端口>/healthz`

初始化后建议第一时间在“设置”页填写“上传链接主机地址”，再生成二维码。

## 4. HTTPS 反向代理

上传链接/二维码必须能从投递者手机访问。**正式使用建议使用 HTTPS 反向代理**，不要直接把 Node 的 HTTP 端口暴露到公网。

### Nginx 示例

```nginx
server {
    listen 443 ssl http2;
    server_name nas.example.com;

    ssl_certificate     /path/to/fullchain.pem;
    ssl_certificate_key /path/to/privkey.pem;

    # 单文件上限按实际需求调整；0 表示不限制，由应用自身限制大小
    client_max_body_size 0;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;

        # 大文件流式上传：关闭请求缓冲，避免反向代理先落盘一份
        proxy_request_buffering off;
        proxy_buffering off;

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # 2GB 大文件 + 慢速手机网络，按实际网络情况调大
        proxy_connect_timeout 60s;
        proxy_send_timeout 3600s;
        proxy_read_timeout 3600s;
    }
}
```

对应应用配置：

```dotenv
# docker-compose 环境
TRUST_PROXY=1
# 让初始设置使用公开地址（也可在管理端“设置”页填写）
POSTOFFICE_PUBLIC_BASE_URL=https://nas.example.com
```

说明：

- 只有 `TRUST_PROXY=1` 时，应用才读取 `X-Forwarded-For` / `X-Forwarded-Proto`；不信任代理时请保持关闭，避免客户端伪造来源 IP 绕过限流。
- “上传链接主机地址”必须是手机可达的协议+域名+端口；**留空时**会自动使用“当前请求主机名 + 应用公开端口”，或者回退到管理员当前访问地址。如果管理员从手机端绿联云 App 的入口网关打开管理端，直接复用网关地址会触发平台的“请使用 PC 浏览器或绿联云客户端”限制，因此 UPK 包默认设置 `POSTOFFICE_PUBLIC_PORT=29090`、`POSTOFFICE_PUBLIC_SCHEME=http`，让二维码指向 NAS 的 `29090` 直连端口。若使用 HTTPS 反向代理或手机无法直接访问 29090，请显式填写“上传链接主机地址”。
- 从手机端绿联云 App 打开管理端后，请确认二维码链接前缀是 `http://<NAS IP>:29090`（或你设置的 HTTPS 域名），而不是绿联云入口域名；如果不是，请在设置中明确填写地址后重新生成二维码。
- 修改主机地址后，旧二维码内的链接不会自动变化；请撤销后重新生成二维码。
- 应用设置了 `Referrer-Policy: no-referrer`，上传页的令牌密钥在 URL 的 `#` 片段中，不会出现在正常 HTTP 请求、Referer 或访问日志中。
- 管理员 Cookie 在 HTTPS/公开地址为 HTTPS 时带 `Secure`。如果通过 HTTPS 反向代理访问但未设置 `TRUST_PROXY=1` 且 public_base_url 为空，Secure 标记可能缺失；建议同时配置 `TRUST_PROXY=1` 与 HTTPS 主机地址。

### 若使用 NAS 自带反向代理

把同样的原则配置进去即可：

- 目标指向小邮局容器的 HTTP 端口；
- 关闭请求体缓冲 / 设置 `client_max_body_size 0`（或至少大于最大文件限制）；
- 延长连接/发送/读取超时；
- 传递 `Host`、`X-Forwarded-Proto`、`X-Forwarded-For`；
- 应用侧设置 `TRUST_PROXY=1` 和 `POSTOFFICE_PUBLIC_BASE_URL`。

## 5. 备份与恢复

### 要备份的内容

1. 应用数据目录（Docker 中为宿主机的 `./data`）：
   - `postoffice.db`（加密数据库）
   - `postoffice.db-wal`
   - `postoffice.db-shm`（SQLite WAL 模式；存在即一起备份）
   - `secrets.key`（打开加密数据库所必需的密钥文件；必须和数据库一起备份）
2. 共享授权目录下的业务文件（收件箱子目录）以及 `.postoffice/recycle/` 中尚在回收站的文件。

### 推荐流程

- 尽量在停止服务后复制，以得到一致的加密数据库和 WAL：`docker compose stop postoffice` → 备份整个数据目录（含 `secrets.key`）→ `docker compose start postoffice`。不要只复制正在写入的 `.db` 而遗漏 WAL/SHM。
- 标准 `sqlite3` 命令行不能直接打开加密数据库；在线备份请使用支持同一加密驱动的工具并同时保管密钥。最稳妥的方式仍是停服复制。
- 恢复时保持数据目录与共享目录的对应关系，并确保 `secrets.key` 与数据库匹配；投递箱数据库里的 `target_dir` 是相对于共享根的路径。
- `secrets.key` 丢失或被替换后，加密数据库无法打开；应用没有密钥恢复后门。请把它和数据库一起放进受控的加密备份。
- 管理端口令哈希在数据库中，备份数据库也意味着备份了管理端凭据材料；请妥善保管备份。
- 忘记管理员口令且没有备份时，目前只能重置应用数据（会丢失投递箱、令牌与文件元数据）；共享目录里的实际文件不会被删除，但应用无法再通过列表定位它们。请谨慎规划备份。

## 6. 升级与排障

- 升级：先备份（含 `secrets.key`）→ 构建/拉取新镜像 → `docker compose up -d`。应用启动时自动执行数据库迁移（`src/migrations/*.sql`，通过 `PRAGMA user_version` 记录版本）。build 8 起，旧版明文数据库会在首次启动时自动迁移为加密数据库；升级后不要直接降级到旧版本。
- 健康检查：`/healthz` 返回 `{ "ok": true }` 即 HTTP 服务存活。容器 `HEALTHCHECK` 每 30 秒检查一次。
- 日志：`docker compose logs -f postoffice`。访问日志只记录脱敏后的路径（`/u/:token`、`/api/upload/:token`），不记录令牌/密钥；业务审计日志在管理端“审计日志”页。
- 上传失败排查顺序：
  1. 手机是否能访问“上传链接主机地址”（同一 Wi-Fi / 端口 / 反向代理）；
  2. 反向代理的超时、请求体限制和 HTTPS 配置；
  3. 共享目录权限（容器运行用户能否在 `/shared/<投递箱目录>` 写入）；
  4. 管理端“设置”里的扩展名黑名单、单文件/令牌/全局限制和限流；
  5. `docker logs` 中是否有 `MOVE_FAILED`、`STORAGE_NOT_WRITABLE`、`ENOSPC` 等错误。
- 清理任务：默认每 60 秒运行一次，启动时也会运行一次。会处理过期令牌、空闲会话、到期文件、回收站到期物理删除、超过 24 小时的临时文件、过期管理员会话和超过保留期的审计日志。可通过 `POSTOFFICE_CLEANUP_INTERVAL_MS` 调整间隔。

## 7. 平台适配 / UPK 打包交接点

当前实现已为平台适配留出以下边界：

1. **共享目录**：代码读取 `POSTOFFICE_SHARED_ROOT`，未设置时回退 `UGAPP_SHARED_DIR`。当前 UPK 通过安装参数 `SHARED_DIR` 挂载到 `/shared`；如果平台注入多个目录或约定不同，需要调整 compose 或后续把代码扩展为多根目录。
2. **反向代理与入口**：应用自带独立管理员口令和 CSRF；尚未解析绿联应用入口的登录态。若平台能在反向代理注入可信管理员身份，可增加一个适配层（读取并校验平台头/会话），而无需改业务 API。
3. **运行时**：Docker 使用 `node:24-bookworm-slim`，依赖 `better-sqlite3-multiple-ciphers`（带加密能力的 SQLite 原生模块，使用包内自带预编译二进制，`npm ci --ignore-scripts` 安装）、`busboy`、`qrcode`。UPK 以 Docker 镜像 tar 形式交付，镜像 tag 与 compose 一致。
4. **打包元数据**：已按官方 `project.yaml` / `docker-compose.yaml` 规范生成，`ugcli check` 通过，并已用 Linux 版 `ugcli` 打包出 amd64/arm64 UPK。隐私政策、技术支持、许可协议、源码链接已公开配置；正式上架仍需替换占位 `app_id`，并完成开发者签名/审核与真机验证。
5. **权限/合规**：需要确认 UGOS 授权目录权限是否被系统重置。应用不依赖文件系统权限做投递箱隔离，投递箱隔离由令牌与数据库控制；即使目录权限较宽，其他投递箱仍不可通过上传端越权访问。
6. **HTTPS 与二维码**：应用当前对非 HTTPS 主机地址给出警告但不强制拒绝，以便 Docker/局域网自测；面向家庭局域网以外使用时，建议通过可信 HTTPS 反向代理或受控平台入口访问，并留意后续版本是否提供“仅允许 HTTPS 生成二维码”的强制开关。
7. **真机验证**：需要在目标 NAS 上验证安装/启动/升级，以及 iOS Safari、Android Chrome、微信内置浏览器、手机图片/视频 HEIC/MP4 上传与 2GB 大文件场景。
