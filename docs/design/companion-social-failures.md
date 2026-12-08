# 伙伴串门与名片的失败提示

名片草拟和串门都在发起方手机上调用模型。一次串门只有两封明信片都写好，控制器才能收取结果。串门中断时，主人下次可以重新发起一次。

| 发起方可观察到的情况 | 结果 | 建议中文 | English |
|---|---|---|---|
| 本机没有配置模型密钥，发送前发现 | `noModel`，零请求 | 给伙伴配好模型，她就能出门了。 | Set up a model so she can head out. |
| 供应商拒绝密钥或所选模型、拒绝生成，或连续两次生成无法读取的名片 | `noModel` | 这次没写好。再试一次，也可以检查模型设置。 | She couldn't finish writing this time. Try again or check the model settings. |
| 已结束的生成触及 token 上限，或对话、收尾未满足结构限制 | `noModel`，无明信片 | 这张明信片还没写完，改天再去吧。 | The postcard isn't finished. She can visit again another day. |
| 无网络、连接超时、回复中途断开、已开始的流内报错，或模型服务暂不可用 | `offline` | 她在半路迷了路，等一会儿再去吧。 | She lost her way. Let her try again in a little while. |
| HTTP 429，或首个非心跳事件即为供应商过载或限流错误 | `rateLimited` | 现在有些拥挤，过会儿再出门吧。 | It's a little crowded. She can head out again later. |
| 名片或串门文案脱敏后仍有可疑私密字段 | `privateText` | 好像写进了私人的事，换句话再试试。 | Something personal slipped in. Rephrase it and try again. |
| 主人主动取消，控制器仍持有这趟出门的取消信号 | `VisitCancelled` | 收起这趟出门的进行中状态，不弹网络或配置错误。 | Clear the outing indicator quietly. |
| 进程已经终止 | 操作没有机会返回 Dart 异常 | 再打开小屋时由控制器恢复持久状态。 | Restore the saved outing state when the room reopens. |

公开错误码会合并一些内部原因。有密钥时，控制器仅凭 `noModel` 无法区分密钥被拒、所选型号不可用、供应商拒答、文案格式错误。此时可按当前操作提供重试，同时给出模型设置入口。检测到本机确实没有密钥时可直接引导配置。串门的业务限额 `dailyCapReached` 由控制器处理，与模型服务返回的 `rateLimited` 分开显示。

完整和部分用量以收到的供应商回执为准。请求可能已送达而对端没有交回完整用量，因此提示中不承诺退回额度或零消耗。名片只在解析失败或输出被截断时重试一次。一次串门的任一阶段失败后，都由主人决定是否重新出门。
