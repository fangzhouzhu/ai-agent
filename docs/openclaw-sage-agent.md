# OpenClaw + Sage Agent 接入说明

[文档导航](README.md) · 适用 `dev`，2026-12-23 核对

Sage 启动后会暴露一个本地 OpenAI-compatible Agent 服务，供 OpenClaw Gateway 路由微信 ClawBot 消息。

## 本地 Agent 地址

- Base URL: `http://127.0.0.1:18790/v1`
- Chat Completions: `http://127.0.0.1:18790/v1/chat/completions`
- Models: `http://127.0.0.1:18790/v1/models`
- Health: `http://127.0.0.1:18790/health`
- Manifest: `http://127.0.0.1:18790/openclaw/agent.json`
- Model: `sage-current`
- API Key: Sage 每次启动时生成新的 Bearer 令牌，固定占位值无法通过鉴权。

## OpenClaw 配置

启动内置 Gateway 时，Sage 会自动写入当前令牌、提供方 `sage` 和默认模型 `sage/sage-current`。在 Sage 中登录微信通道即可。

## 请求与权限

请求需携带 `Authorization: Bearer <本次启动令牌>`。服务只接受本机 Host，拒绝带 Origin 的浏览器请求。重启 Sage 后，旧令牌失效。若网关返回 401，请确认使用当前进程写入的配置。不要将实际令牌放入文档、聊天或日志。详见[接口校验](../src/main/runtime/localAgentAccess.ts)。

外部入口可使用时间、计算、单位换算、搜索和网页读取等受限工具，不能沿用桌面项目的文件操作和终端授权。

接口兼容 OpenAI Chat Completions：

```json
{
  "model": "sage-current",
  "messages": [
    { "role": "user", "content": "你好" }
  ],
  "stream": false
}
```

`stream: true` 时返回 SSE chunk，`stream: false` 时返回普通 JSON。

## 推荐链路

微信 ClawBot / OpenClaw Weixin Channel -> OpenClaw Gateway -> Sage Agent -> OpenClaw Gateway -> 微信

OpenClaw 负责通道、消息路由和回发。Sage 根据消息内容选择模型与允许的工具。可在「设置 → 微信 Bot → 回复模型」选择单独的微信聊天模型或跟随全局聊天模型。桌面对话中的项目、附件和知识库选择不会自动传给此接口。
