# dsh-paste-image-compat

修复粘贴截图到 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 时出现的 **「仅支持 PNG、JPG、WebP、GIF 格式的图片」**。

这是一个 DSH 插件，用来修复输入框拒收剪贴板图片的问题。如果你在某个应用里复制截图，粘贴到 DSH 的对话输入框，可能会被拒绝：

```
仅支持 PNG、JPG、WebP、GIF 格式的图片
Only PNG, JPG, WebP, and GIF images are supported
```

……哪怕这张图本身是完全合法的 PNG。另存为文件再拖入窗口却一切正常——这强烈提示问题出在**剪贴板载荷**上，而不是图片本身。

本插件修复的是粘贴这条路径：它在输入框看到内容之前先接管粘贴，用图片自己的字节判断真实格式，交回一个类型和文件名都与字节一致的图片，再让原生输入框按普通图片粘贴的方式处理。

## 问题到底是什么

DSH 判断一张图片能否被接受，依据的是浏览器为粘贴的 `File` 声明的媒体类型（`file.type`），并把它与一份固定白名单比对。而好几种剪贴板来源写出的类型，恰好不在这个白名单里：

| 来源 | 剪贴板实际给的东西 |
| --- | --- |
| macOS 截图工具 | `image/tiff`——但输入框不接受 TIFF |
| 部分桌面应用 | 完全不声明类型（`""`） |
| 知音楼 / Yach 桌面端 | 一张真正的 PNG，却仍被报为不支持 |

而 DSH 自己的附件服务，判断格式的依据是**读取编码后的字节**。两边的标准不一致，于是粘贴在到达服务之前就被拒了。

拖拽和文件选择器不走这条路径，这也是为什么「先另存为 PNG 再拖进来」总能绕过问题。

## 它做了什么

1. 携带文件、且落在 DSH 输入框内的 `paste` 手势，会在**捕获阶段**被接管——早于输入框自己的处理逻辑。
2. 字节本身已经是 PNG、JPEG 或 GIF 的文件原样保留，只把文件名对齐成真实类型（`pasted-image.png`）。
3. TIFF 载荷会被解码并重新编码成 PNG——优先走页面 canvas，失败时回退到零依赖的 stored-block PNG 编码器。
4. 修复后的文件以一次全新的 `paste` 事件重新派发，因此附件栏、上传、发送 **全都是原生代码路径**。
5. 纯文字粘贴、非图片文件、以及输入框之外的粘贴，**一律不碰**。

成功修复时完全静默；只有当载荷确实无法转换时，插件才会出一次提示。

## 安装

1. 下载本仓库（或 release 里的 zip 包）。
2. 在 DSH 中打开 **插件（Plugins）→ 添加插件（Add plugin）**，选中这个文件夹。
3. **完全退出 DSH 再重新打开**（macOS 上按 `Cmd+Q`——只关窗口不够，DSH 在启动时才加载插件代码）。

验证：往输入框粘贴一张截图，出现缩略图且没有格式报错，即为生效。

### 通过 DSH 插件市场（Discover 页）安装

本仓库同时发布了一个插件市场索引，因此可以不必手动选目录，直接通过 DSH 的 **Discover** 页面发现并安装：

```
https://raw.githubusercontent.com/wuchengfeng/dsh-paste-image-compat/main/index.json
```

把这个地址添加为索引来源（Discover 页添加索引来源，或在 profile 补丁中给 `plugin-market` 行配置 `config.indexes`），然后打开 Discover 安装 **粘贴图片格式修复**。该索引已按 DSH 的 `format 1` 规则校验，每个版本都钉住确切的 commit，安装结果可复现。

### 更新已安装的副本

profile 是以链接方式引用这个目录的，但浏览器会保留页面启动时加载的那一代模块。修改 `client.js` 后，请把 `package.json` 里的 `version` 往上加一位并重新安装（否则插件管理器会报 `already-installed`：先移除 bundle，再重新安装），然后重载页面。

## 支持的 TIFF 布局

- 8 位灰度、RGB、RGBA，带或不带独立的 alpha 平面
- chunky（单一平面交错采样）或 planar（每个 strip 段一个平面）
- 未压缩的 strip 数据，带或不带水平 predictor
- 连续排列的多份 TIFF 文档——多显示器截屏就是这样写出的；取第一张可用图像

Deflate / LZW 压缩的 strip、16 位采样、以及 BigTIFF 会被判为无法转换而不是错误上传；这类图片请先另存为 PNG。单边最大 4096 px 的截图可以处理。

## 行为说明

- 主线程解码器读不了的载荷会回退到 Worker 解码；超过四秒仍无结果的解码会被判为无法转换，而不是卡住输入框。
- 插件只接管进入输入框的图片粘贴，其余粘贴、拖拽、文件选择器交互一律交给原生代码。
- 输入框之外什么都不会改变。没有设置页，也没有常驻 UI。
- 全部在 DSH 的浏览器进程内本地完成，任何图片都不会离开本机。

## 仓库结构

| 路径 | 作用 |
| --- | --- |
| `package.json` | Bundle 清单（`dsh.bundle.patch`、`dsh.client`） |
| `cordis.patch.yml` | 插入 `paste-image-compat` 这行 loader 条目 |
| `index.js` | 宿主端；修复逻辑在浏览器侧，因此这里不注册任何东西 |
| `src/client.js` | 客户端源码：粘贴修复、文案、输入框挂接 |
| `build.js` | 把 `src/client.js` 包装成原生 Client bundle 格式，并内联解码器 |
| `client.js` | 构建产物（自动生成；改完 `src/` 或 `lib/` 后运行 `node build.js`） |
| `lib/signature.js` | 剪贴板格式签名识别 |
| `lib/tiff.js` | TIFF 解码 |
| `lib/png.js` | PNG 编码回退实现 |
| `locale/en.json`、`locale/zh.json` | 插件管理器里的标题与描述 |
| `icon.svg` | 插件图标 |

## 开发

```sh
node build.js     # 由 src/ 和 lib/ 重新生成 client.js
```

没有构建工具链，也不需要安装任何依赖：`client.js` 是一个自包含的单文件模块，符合 DSH 的 Client bundle 格式。

## 相关讨论

DSH 官方仓库中的讨论帖：

- [插件介绍](https://github.com/deepseek-ai/deepseek-harness/discussions/14467)——功能与安装方式
- [底层问题](https://github.com/deepseek-ai/deepseek-harness/discussions/14468)——复现、根因与修复建议

如果你手握 DSH 源码，更持久的修法在上游：输入框应当依据**字节**而不是声明的媒体类型来判断图片格式。在修复覆盖到所有版本之前，这个插件让粘贴这条路径保持可用。

## 许可

MIT
