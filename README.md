# ![](icon.svg) dsh-codex-ua

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)

为 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的模型供应商添加按路由控制的 **Codex User-Agent** 开关。

`DSH ^0.3.0-rc.3` · `按供应商控制` · `并发隔离` · `默认关闭`

## 安装与使用

在 **插件 → 添加插件** 中输入（或选择本地目录安装）：

```text
github:muyni233/dsh-codex-ua
```

1. 启用插件后，打开 **设置 → 模型 → 编辑供应商 → 自定义设置**（新供应商需先创建再编辑）。
2. 开启 **使用 Codex User-Agent**，点击 **应用** 保存（**取消** 丢弃草稿）。

## 功能说明

- **请求级并发隔离**：基于 `llm/stream` + `AsyncLocalStorage` + Undici `dispatcher.compose`，仅替换目标供应商推理作用域内的出站 `User-Agent`，保留代理与共享连接池。
- **精简兼容标识**：默认发送 `codex_cli_rs/0.169.0`，不伪造系统或终端信息。
- **原生界面融合**：嵌入原生「自定义设置」折叠区，复用应用 / 取消按钮，不移动宿主节点或使用 React 私有 API。

## 配置与边界

Profile 配置命名空间：`codex-user-agent`

| 配置键 | 默认值 | 说明 |
| --- | --- | --- |
| `providers` | `{}` | 各供应商路由 ID 的开关状态（`Record<string, boolean>`） |
| `userAgent` | `"codex_cli_rs/0.169.0"` | 自定义出站 `User-Agent` 字符串 |

- **覆盖范围**：支持经全局 Undici 发出的 `pi-ai` HTTP 推理请求（OpenAI Chat Completions / Responses、Anthropic Messages、Gemini API）；不含模型发现、WebSocket、官方 DeepSeek 独立适配器或私有 dispatcher。
- **保存方式**：原生供应商保存成功后再写入 UA 配置（非原子事务，写入失败会提示并保留草稿）。
- **权限边界**：仅改变 HTTP 请求标识，不提供 Codex 授权，不注册模型工具或注入上下文。

## 开发

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run check
pnpm test
```
