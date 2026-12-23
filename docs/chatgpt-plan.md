# ChatGPT 订阅（本地 Sage）

适用于支持 Sign in with ChatGPT 的本地个人项目。模型接入与普通 OpenAI API Key 相互独立。

1. 启动新版 Sage，打开设置 → 模型与连接 → 新增配置，服务商选择 OpenAI · ChatGPT 订阅。
2. 点击 Continue with ChatGPT，在系统浏览器选择自己的 ChatGPT 账户，授权使用订阅额度。
3. 返回 Sage 后读取账户模型目录，保存配置。在聊天模型下拉框中选择可用模型。
4. 用一个简短对话，再验证一个无副作用的本地工具调用。模型是否可用以实际完成的请求为准。

实现中授权凭据仅保存在 Electron 主进程使用的系统加密存储文件，模型配置仅保存连接引用。访问令牌近过期时刷新；退出配置时尝试撤销授权。删除配置后如果远程撤销失败，可在 ChatGPT 设置中手动断开 Sage。

订阅接入仅使用公开 /v1/models 和 /v1/responses，不使用私有 ChatGPT backend-api。Sage 继续管理会话历史、工具执行和权限；响应流必须完整结束才允许处理工具调用。该预览通道不支持图片生成、托管文件搜索、内置 Code Interpreter、原生计算机控制等能力，现有其他供应商不变。超过配额不自动改走付费 API。实际用户权益、地区许可和可用模型取决于 OpenAI。

官方参考：
- https://developers.openai.com/siwc/token-sharing-open-source/sign-in
- https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference
- https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations

离线回归：npm run test:chatgpt-plan。真实登录和至少一次实际请求需要用户交互授权，离线测试不能证明该账户已接通。
