# NAS 小邮局 API 说明（v0.1.0）

本文档描述当前实现；它是 PRD 第 6.4 节 API 草案的落地版本，凡与草案不同之处在对应条目中标注。

- 除文件上传和文件下载外，接口均使用 JSON。
- 错误响应统一为：

```json
{
  "error": {
    "code": "TOKEN_EXPIRED",
    "message": "二维码已过期"
  }
}
```

- 限流响应会带 `Retry-After` 响应头（秒）。
- 所有响应带 `Cache-Control: no-store`（静态资源为 `no-cache`）与安全响应头。
- 系统不发送 CORS 响应头，上传页与管理端都要求同源访问。

## 1. 访问类型

### 1.1 上传端（投递者）

二维码内容是一个链接，格式为：

```text
{baseUrl}/u/{tokenId}#{tokenSecret}
```

- `tokenId` 是 UUID；`tokenSecret` 是 32 字节随机值的 base64url 编码。
- `#` 之后的密钥片段**不会**随 HTTP 请求发送给服务器；上传页 JS 读取后通过 `X-Upload-Token` 请求头发送。
- 服务端只保存 `HMAC-SHA256(secret)`，不存明文；日志也不记录该头或片段。
- `baseUrl` 生成规则（优先级从高到低）：管理端设置的“上传链接主机地址” → 若部署环境声明了应用公开端口（UPK 为 `POSTOFFICE_PUBLIC_PORT=29090`、`POSTOFFICE_PUBLIC_SCHEME=http`），使用请求 Host 的主机名 + 直连端口 → 管理员当前访问地址。这样从手机端绿联云 App 的网关入口打开管理端时，二维码仍指向应用直连端口，而不是会被移动浏览器拦截的绿联云入口。
- `GET /api/upload/:tokenId` 成功时会设置 HttpOnly Cookie `po_us_<tokenId>`，用于把后续上传绑定到同一个上传会话。浏览器/XHR 会自动携带；API 客户端应使用 cookie jar。
- 上传接口不要求管理员会话，也不要求投递者登录。

### 1.2 管理端

- 入口页面：`/admin/`。
- 除 `status / setup / login` 外，`/api/admin/*` 均需管理员会话 Cookie `po_admin`。
- 所有 `POST / PUT / PATCH / DELETE` 管理接口还要求请求头 `X-CSRF-Token`（登录后由 `/api/admin/me` 或登录响应返回）。
- 如果请求带 `Origin`，其 host 必须与当前 Host 或已配置的公开主机地址一致。
- 管理员口令使用 scrypt 加密保存；管理会话 Cookie 为 HttpOnly、SameSite=Strict，HTTPS/公开链接为 HTTPS 时加 Secure。
- 登录接口按 IP 限流（15 分钟 10 次），初始化接口限流（15 分钟 5 次）。

## 2. 公开/健康检查

### `GET /healthz`

返回 `{ "ok": true, "version": "0.1.0" }`。

### `GET /u/:tokenId`

返回上传页 HTML。真正的令牌校验与上传在页面 JS 中完成；缺少 `#tokenSecret` 时页面显示“二维码无效”。

## 3. 上传端 API

### `GET /api/upload/:tokenId`

请求头：`X-Upload-Token: <tokenSecret>`。

成功返回（200）：

```json
{
  "mailboxName": "家庭照片箱",
  "tokenType": "normal",
  "expiresAt": "2026-12-22T09:30:00.000Z",
  "maxFileSize": 2147483648,
  "maxTokenTotal": 2147483648,
  "tokenUsedBytes": 0,
  "tokenRemainingBytes": 2147483648,
  "fileExpireDays": 30,
  "blockedExtensions": ["exe", "bat", "cmd"],
  "uploadConcurrency": 2,
  "oneTime": false,
  "oneTimeAutoCompleteSeconds": 30,
  "oneTimeIdleSeconds": 300,
  "sessionFileCount": 0
}
```

同时可能设置上传会话 Cookie。若令牌不存在、密钥不匹配或已失效，返回 404/410。

错误码：

| HTTP | code | 含义 |
|---|---|---|
| 404 | `TOKEN_INVALID` | 令牌不存在或密钥不匹配 |
| 409 | `MAILBOX_DISABLED` | 投递箱已停用 |
| 410 | `TOKEN_EXPIRED` | 普通/一次性令牌已过 TTL（同时把状态标记为 expired） |
| 410 | `TOKEN_USED` | 一次性令牌已使用 |
| 410 | `TOKEN_REVOKED` | 管理员已撤销 |
| 429 | `RATE_LIMITED` | 频率限制（信息接口本身不限流，主要出现在后续上传） |

### `POST /api/upload/:tokenId`

请求头：

- `X-Upload-Token: <tokenSecret>`（必需）
- `Cookie: po_us_<tokenId>=...`（浏览器自动；无 Cookie 时会新建上传会话，一次性令牌可能因此新建/复用会话，详见第 7 节）
- 二选一的上传体格式：
  1. **原始流式**：`Content-Type: application/octet-stream`，`X-File-Name: encodeURIComponent(原始文件名)`，请求体即文件内容。
  2. **multipart/form-data**：字段名 `file`，一次请求一个文件；文件名取 multipart part 的 filename。支持 `curl -F` 等客户端。

原文件名、长度和内容类型以服务端接收到的文件名为基础；MIME 由文件内容识别，不信任客户端声明的 Content-Type。

每次请求只处理一个文件。多文件由前端并发发起多个请求（默认并发 2）；也支持 multipart 的单个文件请求。

成功返回（201）：

```json
{
  "file": {
    "id": "2f4d...",
    "originalName": "周末合照.jpg",
    "size": 120000,
    "mime": "image/jpeg",
    "category": "image",
    "createdAt": "2026-12-22T09:00:00.000Z",
    "expireAt": "2027-01-21T09:00:00.000Z"
  },
  "tokenRemainingBytes": 2147363648,
  "oneTime": false,
  "sessionFileCount": 1
}
```

失败会清理临时文件。典型错误：

| HTTP | code | 含义 |
|---|---|---|
| 400 | `MISSING_FILENAME` / `MISSING_FILE` / `INVALID_MULTIPART` / `MULTIPLE_FILES` | 请求格式问题 |
| 400 | `EMPTY_FILE` | 空文件 |
| 413 | `FILE_TOO_LARGE` | 超过投递箱单文件上限 |
| 413 | `TOKEN_QUOTA_EXCEEDED` | 超过该二维码累计上限 |
| 507 | `GLOBAL_QUOTA_EXCEEDED` | 达到全局存储配额 |
| 415 | `FILE_TYPE_BLOCKED` | 扩展名黑名单或内容 MIME 属于可执行/主动内容 |
| 410 | `TOKEN_EXPIRED` / `TOKEN_USED` / `TOKEN_REVOKED` / `SESSION_EXPIRED` | 令牌或会话已失效 |
| 409 | `MAILBOX_DISABLED` | 投递箱停用 |
| 404 | `ROOT_UNAVAILABLE` | 投递箱绑定的共享文件夹当前不可用（平台授权目录未挂载） |
| 429 | `RATE_LIMITED` | IP、令牌或全局限流；`Retry-After` 秒 |
| 499 | `UPLOAD_ABORTED` | 客户端中断（通常客户端收不到响应体） |
| 500 | `MOVE_FAILED` / `UPLOAD_FAILED` / `STORAGE_NOT_WRITABLE` | 服务端/目录问题 |
| 507 | `STORAGE_FULL` | NAS 磁盘空间不足 |

限流规则：IP 计数在令牌校验之前进行，失败的上传尝试也会计数；令牌计数在认证之后；全局计数与 IP 同层。默认 IP 10 次/分钟、令牌 60 次/分钟、全局 600 次/分钟，可在管理端设置。

### `POST /api/upload/:tokenId/complete`

请求头：`X-Upload-Token`、`Cookie`（如有）。

- 结束当前上传会话。
- 若是一次性令牌且本会话已有成功上传，令牌状态变为 `used`，之后再次访问或上传返回 410 `TOKEN_USED`。
- 若仍有文件在上传（`active_uploads > 0`），返回 409 `UPLOAD_IN_PROGRESS`。
- 正常情况返回：

```json
{ "ended": true, "tokenStatus": "used" }
```

- 令牌已 used/expired/revoked 时幂等返回当前状态（不会报错），方便页面卸载时的 `keepalive` 请求。
- 普通令牌结束会话后仍可在 TTL 内再次打开上传页（会新建会话）。

## 4. 管理端认证 API

### `GET /api/admin/status`

无需登录。返回：

```json
{
  "setupRequired": false,
  "authenticated": true,
  "version": "0.1.0",
  "csrfToken": "..."
}
```

`setupRequired=true` 表示还没有管理员，需要用日志中的安装码初始化。

### `POST /api/admin/setup`

请求体：`{ "setupCode": "XXXX-XXXX-XXXX-XXXX", "password": "至少8位" }`。仅在尚未初始化时可用；成功后自动登录并返回 `csrfToken`、`expiresAt`。安装码只对本次进程启动有效，初始化后失效。

### `POST /api/admin/login`

请求体：`{ "password": "..." }`。成功返回 `{ ok, csrfToken, expiresAt }` 并设置管理 Cookie。失败返回 401 `INVALID_CREDENTIALS`；没有管理员返回 409 `SETUP_REQUIRED`。

### `GET /api/admin/me`

返回当前管理员、CSRF Token、版本与运行环境摘要：

```json
{
  "authenticated": true,
  "csrfToken": "...",
  "version": "0.1.0",
  "runtime": {
    "sharedRoot": "/shared",
    "dataDir": "/app/data",
    "publicBaseUrl": "https://nas.example.com",
    "trustProxy": true,
    "node": "v24.x"
  }
}
```

### `POST /api/admin/logout`

需要 CSRF。删除当前管理会话并清 Cookie。

### `POST /api/admin/password`

请求体：`{ "currentPassword": "...", "newPassword": "..." }`。需要 CSRF。成功后**删除所有管理会话**并清 Cookie，需要重新登录。

## 5. 投递箱 API

字段使用 camelCase；数据库内部使用 snake_case。

### `GET /api/admin/mailboxes`

返回：

```json
{
  "mailboxes": [
    {
      "id": "uuid",
      "name": "家庭照片箱",
      "rootId": "primary",
      "rootName": "主共享文件夹",
      "targetDir": "Family/Uploads",
      "maxFileSize": 2147483648,
      "maxTokenTotal": 2147483648,
      "defaultExpireDays": 30,
      "oneTimeEnabled": true,
      "status": "active",
      "createdAt": "...",
      "updatedAt": "...",
      "fileCount": 3,
      "recycleCount": 1,
      "activeTokenCount": 2
    }
  ]
}
```

`fileCount` 只统计 `active`；`recycleCount` 统计 `recycled`；`activeTokenCount` 统计未过期的 `active` 令牌。

### `POST /api/admin/mailboxes`

需要 CSRF。请求体：

```json
{
  "name": "家庭照片箱",
  "rootId": "primary",
  "targetDir": "Family/Uploads",
  "maxFileSize": 2147483648,
  "maxTokenTotal": 2147483648,
  "defaultExpireDays": 30,
  "oneTimeEnabled": true
}
```

- `rootId` 选择共享文件夹：`primary`（安装时选择的主共享文件夹）或 `extra:<名称>`（安装/配置参数中填写的额外可访问文件夹，或平台应用设置中新增的可访问文件夹）；省略时为 `primary`。
- `targetDir` 必须是相对于所选共享文件夹的相对路径（允许 `/` 分隔，拒绝 `..`、绝对路径、盘符、连续斜杠、隐藏目录/文件、以 `#` 开头的系统目录、`.postoffice` 保留目录）；保存时会在该共享文件夹下逐段安全创建并校验符号链接。
- 大小单位为字节。可选字段 `status` 为 `active`/`disabled`。
- 成功返回 201 与 `{ mailbox }`。

### `GET /api/admin/mailboxes/:id`

返回 `{ mailbox }` 或 404。

### `PUT /api/admin/mailboxes/:id`

需要 CSRF。字段同创建；只提交需要修改的字段即可，未提交字段保留原值。更改 `targetDir` 只影响后续上传和恢复目标，已有文件仍保留在其原目录并通过文件记录定位。

### `DELETE /api/admin/mailboxes/:id`

需要 CSRF。若该投递箱仍有非 `deleted` 文件（包括 active、recycled、staging），返回 409 `MAILBOX_NOT_EMPTY`。仅剩已彻底删除的历史记录时允许删除，并自动清理这些历史记录、令牌和会话。**不会删除共享目录里的文件夹**。

### 共享文件夹与目录浏览

需要管理员 Cookie。

#### `GET /api/admin/storage/roots`

返回主共享文件夹和额外可访问文件夹：

```json
{
  "roots": [
    { "id": "primary", "name": "主共享文件夹", "kind": "primary", "available": true, "writable": true, "isPrimary": true },
    { "id": "extra:Photos", "name": "Photos", "kind": "extra", "available": true, "writable": true, "isPrimary": false }
  ]
}
```

- `extra:<名称>` 是 `POSTOFFICE_EXTRA_ROOTS_DIR` 下的直接子目录名。UPK 中来源包括：安装/配置参数 `EXTRA_DIR_1`–`EXTRA_DIR_4`（目录名为 `extra-1`–`extra-4`，`name` 显示为宿主机原文件夹名），以及平台应用设置中新增的可访问文件夹（由应用安装目录 `shared/` 挂载到 `/ugapp-shared`）。应用内新建投递箱时通过 `rootId` 选择，不需要使用这个目录名。
- `available=false` 表示该共享根当前无法读取（可能是尚未挂载、链接断开或平台授权为空）；UI 会显示“不可用”，不能用于上传。
- `volume1`、`volume2` 这类整卷根目录不会出现在列表中；显示名相同的共享根只返回一个（主根优先）。
- 主根的 `name` 来自 `POSTOFFICE_PRIMARY_ROOT_LABEL` 的文件夹名；未配置时为“主共享文件夹”。UPK 包会传入安装时选择的主文件夹路径。
- 响应不包含容器内物理路径。

#### `GET /api/admin/storage/dirs?root=<rootId>&path=<相对路径>`

浏览某个共享文件夹下的子目录：

```json
{
  "root": { "id": "extra:Photos", "name": "Photos", "kind": "extra", "available": true, "writable": true, "isPrimary": false },
  "path": "2026",
  "parent": "",
  "directories": [
    { "name": "Trip", "path": "2026/Trip" }
  ],
  "writable": true,
  "maxDepthReached": false
}
```

- `path` 省略或为空表示列出根目录；拒绝 `..`、绝对路径、隐藏目录、以 `#` 开头的系统目录和连续斜杠。
- 只返回普通子目录，不返回文件；隐藏目录、`#recycle` 等 `#` 开头目录、`.postoffice` 与符号链接目录会被跳过。
- 目录不存在返回 404 `DIR_NOT_FOUND`；根不可用返回 404 `ROOT_UNAVAILABLE`。

## 6. 令牌与二维码 API

### `GET /api/admin/tokens?mailboxId=<id>`

返回 `{ tokens: [...] }`，按创建时间倒序。列表项：

```json
{
  "id": "uuid",
  "mailboxId": "uuid",
  "mailboxName": "家庭照片箱",
  "type": "normal",
  "label": null,
  "status": "active",
  "displayStatus": "unused",
  "expiresAt": "...",
  "createdAt": "...",
  "usedAt": null,
  "revokedAt": null,
  "maxTotalSize": 2147483648,
  "usedBytes": 0,
  "secretReplayable": true
}
```

`displayStatus`：`unused`（未使用）/`in_use`（使用中）/`used`/`expired`/`revoked`。`status` 为数据库状态：`active|used|revoked|expired`。列表响应不包含密钥或哈希；`secretReplayable=true` 表示该令牌的密钥可由服务器内部密钥重新派生，可在历史记录中再次显示二维码。旧版本随机生成的令牌该字段为 `false`。

### `POST /api/admin/tokens`

需要 CSRF。请求体：

```json
{
  "mailboxId": "uuid",
  "type": "normal",
  "ttlSeconds": 1800,
  "label": "给妈妈"
}
```

- `type`：`normal` 或 `one_time`；`one_time` 需要投递箱 `oneTimeEnabled=true`。
- `ttlSeconds` 可省略；若提供，必须是 600–7200 的整数（10 分钟–2 小时）。
- `label` 可选，最多 80 字符。
- 令牌累计上限取投递箱的 `maxTokenTotal`。
- 成功返回 201：

```json
{
  "token": { "...": "同列表项，含 displayStatus" },
  "link": "https://nas.example.com/u/<tokenId>#<tokenSecret>",
  "qrSvg": "<svg ...>...</svg>",
  "qrDataUrl": "data:image/svg+xml;base64,...",
  "baseUrl": "https://nas.example.com",
  "warnings": ["..."]
}
```

**重要**：`link`/`qrSvg`/`qrDataUrl` 含上传密钥。创建响应之后，只要该令牌的 `secretReplayable=true`，可调用下文 `GET /api/admin/tokens/:id/qrcode` 再次获取同一密钥生成的二维码链接；旧版本随机生成密钥的令牌无法恢复，只能撤销后重新生成。数据库只保存 `HMAC-SHA256` 哈希；新令牌的上传密钥由应用数据目录中的内部密钥按令牌 ID 派生。

`warnings` 可能提示：未配置“上传链接主机地址”、当前链接不是 HTTPS。

### `GET /api/admin/tokens/:id/qrcode`

需要管理员会话。返回已生成令牌的链接与二维码，用于历史记录中再次展示、复制、下载或打印：

```json
{
  "token": { "...": "同列表项" },
  "link": "https://nas.example.com/u/<tokenId>#<tokenSecret>",
  "qrSvg": "<svg ...>...</svg>",
  "qrDataUrl": "data:image/svg+xml;base64,...",
  "baseUrl": "https://nas.example.com",
  "warnings": ["..."],
  "replayed": true
}
```

- 链接基于**当前**“上传链接主机地址”生成；设置改变后再次展示会得到新主机地址的链接，令牌 ID 与密钥不变。
- 令牌已撤销/已使用/已过期、投递箱已停用时仍可查看，但 `warnings` 会提示扫码无法上传。
- 旧版本生成、无法恢复密钥的令牌返回 **409 `TOKEN_SECRET_UNAVAILABLE`**。
- 每次展示会写入审计 `token.reveal`（不记录密钥）。

### `POST /api/admin/tokens/:id/revoke`

需要 CSRF。将有效中的令牌状态改为 `revoked`，并把其所有开启中的上传会话标为结束。已用过/过期/已撤销的令牌返回 409（已撤销的重复调用幂等返回 200）。

## 7. 上传会话与一次性语义

- `GET /api/upload/:tokenId` 或上传请求会创建/复用一个 `upload_sessions` 记录。
- 一次性令牌同一时刻只保留一个 open 会话；拿到旧 Cookie 或没有 Cookie 的访问会复用该 open 会话（方便页面刷新）。
- 一次性令牌的会话在以下任一情况下结束：
  1. 成功页点击“完成投递”/调用 `/complete`；
  2. 前端成功后倒计时结束（默认 30 秒，可配 0 关闭）；
  3. 页面 `pagehide` 时前端用 `keepalive` 请求 `/complete`（浏览器不保证一定能发出）；
  4. 后台清理任务发现会话空闲超过 `one_time_idle_seconds`（默认 300 秒）且没有正在进行的上传。
- 会话结束时若 `file_count > 0`，一次性令牌置为 `used`。
- 上传文件过程中（`active_uploads > 0`）不会被空闲清理任务结束。
- 普通令牌的会话同样会被空闲清理结束，但令牌本身不会因此失效。

## 8. 文件 API

### `GET /api/admin/files`

查询参数：

| 参数 | 说明 |
|---|---|
| `mailboxId` | 投递箱 ID，可选 |
| `status` | `active`（默认）/`recycled`/`deleted`/`staging`/`all` |
| `type` | 分类：`image`/`video`/`document`/`other` |
| `search` | 原始文件名关键字（LIKE 转义） |
| `from` / `to` | 上传时间起止，任意 `Date.parse` 可解析的字符串；建议 ISO 8601 |
| `page` | 页码，默认 1 |
| `pageSize` | 每页 1–100，默认 20 |

返回：

```json
{
  "files": [
    {
      "id": "uuid",
      "mailboxId": "uuid",
      "mailboxName": "家庭照片箱",
      "rootId": "primary",
      "rootName": "主共享文件夹",
      "originalName": "周末合照.jpg",
      "size": 120000,
      "mime": "image/jpeg",
      "sha256": "...",
      "category": "image",
      "status": "active",
      "expireAt": "...",
      "recycledAt": null,
      "purgeAt": null,
      "deletedAt": null,
      "createdAt": "...",
      "updatedAt": "..."
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "totalPages": 1
}
```

不返回物理存储路径与 `stored_name`，避免把内部路径暴露给前端。

### `GET /api/admin/files/:id/download`

返回 `application/octet-stream` 附件，文件名通过 `Content-Disposition` 的 `filename*` 给出。可下载 active 或 recycled 文件；deleted 返回 404。需要管理员 Cookie（无需 CSRF）。会写审计日志 `file.download`。

### `PATCH /api/admin/files/:id`

需要 CSRF。请求体：

```json
{
  "category": "document",
  "expireAt": "2027-06-01T04:30:00.000Z"
}
```

- `category` 可设为 `image|video|document|other`。
- `expireAt` 必须是有效时间字符串，转换为 ISO 保存。
- 只能修改 active/recycled 文件；deleted 返回 409。
- 对 recycled 文件修改 `expireAt` 不会改变 `purgeAt`（回收站清理时间由移入时确定）。

### `DELETE /api/admin/files/:id`

需要 CSRF。

- 默认（无 `permanent`）：active 文件移入回收站；recycled 文件返回 409 `FILE_RECYCLED`，请使用 `?permanent=1` 或 `/purge`。
- `?permanent=1`：物理删除并标记 `deleted`（允许直接永久删除 active 文件，UI 只对回收站文件展示该操作）。

### `POST /api/admin/files/:id/recycle`

需要 CSRF。将 active 文件移入回收站，设置 `purge_at = now + recycle_days`。

### `POST /api/admin/files/:id/restore`

需要 CSRF。将 recycled 文件移回投递箱当前目标目录；有效期重置为当前投递箱默认保存天数，清除回收站时间字段。若原投递箱或共享目录不可用、回收站文件缺失则返回错误。

### `POST /api/admin/files/:id/purge`

需要 CSRF。彻底删除 recycled 文件（active 文件返回 409，需先移入回收站；可使用上面的 DELETE `permanent=1` 直接永久删除 active）。

### `POST /api/admin/files/batch`

需要 CSRF。请求体：

```json
{ "ids": ["uuid", "..."], "action": "recycle" }
```

`action`：`recycle` / `restore` / `purge`；`purge` 只处理回收站文件。最多 200 个 ID。逐项处理，不因为单项失败中断：

```json
{
  "results": [
    { "id": "uuid", "ok": true },
    { "id": "uuid2", "ok": false, "error": { "code": "FILE_NOT_RECYCLED", "message": "..." } }
  ],
  "succeeded": 1,
  "failed": 1
}
```

HTTP 状态始终为 200（单个接口错误除外）。

## 9. 设置、统计与审计

### `GET /api/admin/settings`

返回 `{ settings, runtime }`：

```json
{
  "settings": {
    "public_base_url": "",
    "default_max_file_size": 2147483648,
    "default_max_token_total": 2147483648,
    "default_file_expire_days": 30,
    "default_token_ttl_seconds": 1800,
    "ip_rate_limit_per_min": 10,
    "token_rate_limit_per_min": 60,
    "global_rate_limit_per_min": 600,
    "extension_blacklist": "exe,bat,...",
    "recycle_days": 7,
    "global_quota_bytes": 53687091200,
    "upload_concurrency": 2,
    "one_time_idle_seconds": 300,
    "one_time_auto_complete_seconds": 30,
    "admin_session_hours": 12,
    "audit_retention_days": 180,
    "ai_enabled": 0
  },
  "runtime": { "sharedRoot": "/shared", "dataDir": "/app/data", "trustProxy": false, "version": "0.1.0" }
}
```

### `PUT /api/admin/settings`

需要 CSRF。请求体可以是 `{ "settings": { ...部分字段... } }` 或直接提交字段对象；只更新提交的字段。每个字段有范围/格式校验，校验失败返回 400 `VALIDATION_ERROR`。不能修改内部密钥设置（`token_pepper`、`ip_hash_salt` 等）。`ai_enabled` 当前只能是 0。`public_base_url` 只接受协议+域名+端口，不允许携带路径、查询、片段或账号密码。

### `GET /api/admin/stats`

```json
{
  "stats": {
    "todayUploads": 3,
    "activeFiles": 2,
    "recycledFiles": 1,
    "activeMailboxes": 1,
    "totalMailboxes": 1,
    "activeTokens": 2,
    "usedBytes": 4096,
    "globalQuotaBytes": 53687091200,
    "disk": { "freeBytes": 123, "totalBytes": 456 }
  }
}
```

`todayUploads` 以服务器本地时区的当天 0 点起算；“今日”与 `TZ` 环境有关。

### `GET /api/admin/audit`

查询参数：`page`（默认 1）、`pageSize`（1–100，默认 50）、`action`（动作精确匹配）。

返回：

```json
{
  "logs": [
    {
      "id": 12,
      "actor": "admin",
      "action": "token.create",
      "target": "token uuid",
      "detail": { "mailboxId": "...", "type": "normal", "ttlSeconds": 1800 },
      "ipHash": "…",
      "createdAt": "..."
    }
  ],
  "page": 1,
  "pageSize": 50,
  "total": 12
}
```

动作包含：`admin.setup/login/login_failed/logout/password_change`、`mailbox.create/update/delete`、`token.create/reveal/revoke`、`file.upload/recycle/restore/purge/download/update/recover`、`settings.update`。日志不含令牌密钥、文件内容，IP 只保存带盐摘要。

## 10. 示例

### 普通二维码 + 原始流式上传（curl）

```bash
# 管理员登录（保存 Cookie，拿到 csrfToken）
curl -c cookies.txt -H 'content-type: application/json' \
  -d '{"password":"your-password"}' \
  http://127.0.0.1:8080/api/admin/login

# 创建投递箱（把 <csrf> 换成登录响应中的 csrfToken）
curl -b cookies.txt -H 'content-type: application/json' -H 'x-csrf-token: <csrf>' \
  -d '{"name":"照片箱","targetDir":"Family/Uploads"}' \
  http://127.0.0.1:8080/api/admin/mailboxes

# 生成二维码（返回 link / qrDataUrl）
curl -b cookies.txt -H 'content-type: application/json' -H 'x-csrf-token: <csrf>' \
  -d '{"mailboxId":"<mailboxId>","type":"normal","ttlSeconds":1800}' \
  http://127.0.0.1:8080/api/admin/tokens
```

拿到 `link` 后：

```bash
# 拆出 tokenId 与 # 后的 secret
curl -c upload-cookies.txt \
  -H 'x-upload-token: <secret>' \
  http://127.0.0.1:8080/api/upload/<tokenId>

# 原始流式上传（文件名 URL 编码）
curl -b upload-cookies.txt \
  -H 'x-upload-token: <secret>' \
  -H 'x-file-name: %E7%85%A7%E7%89%87.jpg' \
  -H 'content-type: application/octet-stream' \
  --data-binary @photo.jpg \
  http://127.0.0.1:8080/api/upload/<tokenId>
```

### 一次性令牌 + multipart 上传

```bash
curl -b upload-cookies.txt \
  -H 'x-upload-token: <secret>' \
  -F 'file=@photo.jpg' \
  http://127.0.0.1:8080/api/upload/<tokenId>

curl -b upload-cookies.txt -X POST \
  -H 'x-upload-token: <secret>' \
  http://127.0.0.1:8080/api/upload/<tokenId>/complete
```

## 11. 与 PRD API 草案的差异

| 草案 | 实现 |
|---|---|
| `GET /api/tokens/{id}/qrcode` | 已实现为 `GET /api/admin/tokens/:id/qrcode`（管理员会话）。新令牌的密钥由内部密钥按令牌 ID 派生，可再次生成同一链接的二维码；旧随机密钥令牌返回 409。 |
| `POST /api/upload/{token}` 仅 multipart | 同时支持原始流式（`application/octet-stream` + `X-File-Name`）与 multipart 单文件；前端使用原始流式以获得准确进度。 |
| `GET /api/files?...` 等无 `/admin` 前缀 | 所有管理接口统一加 `/api/admin/` 前缀，上传接口保持 `/api/upload/`。 |
| 文件列表只按投递箱/类型/时间 | 还支持状态（active/recycled/deleted/staging/all）、文件名搜索、日期起止、分页。 |
| `DELETE /api/files/{id}` | 改为 `DELETE /api/admin/files/:id`（默认移入回收站）或 `?permanent=1`；另提供 recycle/restore/purge 与 batch 接口。 |
