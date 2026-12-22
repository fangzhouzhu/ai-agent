# OpenClaw + Sage Agent 接入说明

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

## 请求格式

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

Sage 负责模型、Skills、RAG 和工具策略；OpenClaw 负责微信通道、消息路由和回发。
