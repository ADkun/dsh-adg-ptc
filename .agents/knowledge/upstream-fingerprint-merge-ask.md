---
kind: knowledge
status: confirmed
topic: harness-identity
sources:
  - "用户 2026-12-19 明确指令：以后上游原仓库有指纹相关更新，先询问用户是否合入 harness-identity"
updated: 2026-12-19
---

**结论**：以后检测到上游原仓库的指纹/品牌去标识相关更新，不自动合入、不自动排除；必须先询问用户是否把该更新重实现到 dsh-adg-ptc 的 harness-identity。dsh-unrestricted 继续不负责去指纹。