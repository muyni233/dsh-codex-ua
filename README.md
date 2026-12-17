[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)

# dsh-codex-ua

为 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的模型供应商添加 **Codex User-Agent 开关**。

按供应商控制 · 并发隔离 · 不改核心 · 保留代理与连接池

## 安装与使用

在 **插件 → 添加插件** 中输入：

```text
github:muyni233/dsh-codex-ua
```

打开 **设置 → 模型 → 编辑供应商 → 自定义设置**，启用 **使用 Codex User-Agent**。
沿用原有的 **应用 / 取消**：应用保存，取消放弃草稿。默认关闭，新供应商需先创建再编辑。开关由用户配置；插件不会注册模型可调用的工具，也不会往模型请求添加提示词、消息或工具定义。

默认 UA：`codex_cli_rs/0.169.0`。这是精简的兼容预设，不伪造系统和终端信息；可通过插件配置 `userAgent` 自定义。

## 实现与边界

- **请求**：通过公开的 Undici dispatcher 接口，在已开启供应商的推理作用域和 endpoint 范围内替换 UA；不改全局 `fetch`、认证头或请求体。
- **界面**：控件渲染在原生「自定义设置」正文，使用其应用 / 取消按钮。兼容层只观察当前卡片，不搬移宿主节点、不使用 React 私有 API、不新增分组。
- **保存**：供应商编辑器成功后再写入 UA 配置。两者不是原子事务；UA 写入失败会明确提示，并保留重试草稿。
- **范围**：支持 pi-ai 的标准 OpenAI Chat Completions / Responses、Anthropic Messages、Gemini HTTP 请求；不覆盖模型发现、WebSocket、官方 DeepSeek 独立适配器或自带 dispatcher 的传输。自定义中间件在同一请求域与 endpoint 范围内的其他 POST 也会匹配。

> 适配 **DSH ^0.3.0-rc.3**，依赖 **Undici ~8.12.4**。原生编辑器结构变化时不回退到卡片外显示；升级 DSH 后需重新验证。UA 只改变请求标识，不提供 Codex 授权。

## 开发

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run check
pnpm test
```

测试覆盖真实 HTTP 出站头、并发、代理、取消、重定向和卸载。[运行时集成测试](<test/runtime-integration.mjs>) 使用已安装的 DSH 检查 `engines.dsh`，并通过本地 HTTP 接收端验证四种 pi-ai 协议。设置 `DSH_INSTALL_DIR`、`ELECTRON_RUN_AS_NODE=1` 后使用安装的 Electron 运行；测试不读取真实凭据。浏览器内的兼容桥接仍需在已启用插件的 DSH 页面核验。
