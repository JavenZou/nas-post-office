# NAS 小邮局 · 软件许可与第三方开源声明

最后更新：2026-12-25

本文件是 NAS 小邮局（以下简称“本应用”）的使用许可说明，以及本应用所使用第三方开源组件的许可声明。本应用原始代码由 **Javen Zou** 开发；第三方组件仍归各自作者所有，并继续适用其原始许可。

## 1. 软件使用许可

- 本应用的原创代码、界面、图标与文档（不含第三方组件）版权归 **Javen Zou** 所有，保留所有权利。
- 在你合法取得本应用安装包或源码副本的前提下，允许为个人自用或内部测试而安装、运行和备份本应用。
- 除适用法律明确允许、第三方组件自身许可明确允许，或另行取得书面许可外，不得将本应用或其原创部分作为商业托管服务转售、冒充为自己的原创作品，或删除、伪造版权与许可声明。
- 本应用通过绿联云应用中心分发时，还应遵守平台适用的开发者协议与用户条款。
- 本应用按“现状”提供，不对适销性、特定用途适用性或不侵权作明示或默示保证。请自行保留数据与备份。

上述限制不改变、也不限制任何第三方开源组件依据其自身许可所赋予你的权利。

## 2. 生产依赖与许可

本应用随安装包分发以下 npm 生产依赖（含传递依赖）。名称与版本来自仓库的 `package.json` 与 `package-lock.json`，许可标识取自各包发布的元数据。

### MIT License（26 个包）

| 包 | 版本 | 许可 |
| --- | --- | --- |
| `better-sqlite3-multiple-ciphers` | 13.2.0 | MIT |
| `busboy` | 1.6.0 | MIT |
| `streamsearch` | 1.1.0 | MIT |
| `node-addon-api` | 8.9.2 | MIT |
| `qrcode` | 1.5.4 | MIT |
| `dijkstrajs` | 1.0.3 | MIT |
| `pngjs` | 5.0.0 | MIT |
| `yargs` | 15.4.1 | MIT |
| `ansi-regex` | 5.0.1 | MIT |
| `ansi-styles` | 4.3.0 | MIT |
| `camelcase` | 5.3.1 | MIT |
| `color-convert` | 2.0.1 | MIT |
| `color-name` | 1.1.4 | MIT |
| `decamelize` | 1.2.0 | MIT |
| `emoji-regex` | 8.0.0 | MIT |
| `find-up` | 4.1.0 | MIT |
| `is-fullwidth-code-point` | 3.0.0 | MIT |
| `locate-path` | 5.0.0 | MIT |
| `p-limit` | 2.3.0 | MIT |
| `p-locate` | 4.1.0 | MIT |
| `p-try` | 2.2.0 | MIT |
| `path-exists` | 4.0.0 | MIT |
| `require-directory` | 2.1.1 | MIT |
| `string-width` | 4.2.3 | MIT |
| `strip-ansi` | 6.0.1 | MIT |
| `wrap-ansi` | 6.2.0 | MIT |

### ISC License（7 个包）

| 包 | 版本 | 许可 |
| --- | --- | --- |
| `cliui` | 6.0.0 | ISC |
| `get-caller-file` | 2.0.5 | ISC |
| `require-main-filename` | 2.0.0 | ISC |
| `set-blocking` | 2.0.0 | ISC |
| `which-module` | 2.0.1 | ISC |
| `y18n` | 4.0.3 | ISC |
| `yargs-parser` | 18.1.3 | ISC |

## 3. 许可文本与获取源代码

- 各依赖的完整版权声明、许可文本与源代码可在其 npm 包目录（安装依赖后位于 `node_modules/<包名>/`）或对应上游仓库中查阅。本应用容器镜像保留依赖包内的许可文件。
- **MIT License** 与 **ISC License** 均允许在遵守其版权与许可声明的前提下使用、复制、修改和分发；按相应许可要求，分发时应保留原版权声明与许可文本。
- 本应用的公开仓库为 <https://github.com/JavenZou/nas-post-office>。第三方组件的源代码请以各包发布的仓库或 npm 包 `repository` 字段为准。

## 4. 容器基础组件

本应用以 Docker 镜像形式交付，镜像基于官方 `node:24-bookworm-slim` 构建，包含 Node.js 运行时及 Debian 基础系统组件。这些组件分别遵循 Node.js 与 Debian 发行版随附的许可（包含 MIT、BSD、ISC、Apache-2.0 等），其完整许可文本与版权信息随对应基础镜像或系统包提供，不因本应用的使用许可而改变。

## 5. 更新

升级依赖版本时，应同步更新本文件中的组件清单与许可信息，并重新核对 `package-lock.json`、实际安装的依赖包及镜像内的许可文本。
