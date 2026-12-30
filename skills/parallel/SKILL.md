---
name: parallel
description: 把任务拆给子代理并发完成，缩短整体耗时（用户 /parallel 触发）
disable-model-invocation: true
---

# Parallel

把任务拆成互不依赖的子任务，一次全部 `delegate` 给子代理并发去做，别等一个完成再派下一个。

每个子代理只写自己的独立文件或目录，不并发改同一份共享状态；拆不出两个互不依赖的子任务就自己做。

汇总子代理的结果、验证并交付。
