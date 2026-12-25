# ledger 开发说明

公开静态网页。数据、照片、密钥、个人经历和真实测试样本都不得提交。设备上的补充开发笔记仅本地保存，见 development.local.md（如有）。涉及数据格式、迁移或功能变更时先读相关笔记并以现有代码为准。

- index.html 加载 js/start.js。设备口令验证成功后才加载 js/main.js。浏览器持久化必须通过 js/vault.js。不得添加运行时可配置的 API 地址。
- GitHub 访问封装在 js/github.js，缓存、排队、同步在 js/store.js。默认只允许本站仓库。联动和 AI 必须分别由用户开启。
- 每次改动使用虚构数据补充测试。运行 python3 tests/test_app.py 和 python3 tests/test_privacy.py。纯计算测试见 tests 目录。不得对真实仓库做写入测试。
- 推送 main 会发布网页。提交前检查暂存内容与个人身份元数据。
