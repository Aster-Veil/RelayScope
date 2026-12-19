# RelayScope 前后端接口

前端与后端同源，默认 `http://127.0.0.1:4765`。使用 `frontend/ui.js` 的 `api(route, params, method)` 调用。JSON 接口要求请求头 `X-RelayScope: 1`。参数放在 URL 查询串，用 `URLSearchParams` 编码。所有时间戳都是 Unix 秒，时长单位为秒。事件 ID 作为不透明字符串传递，使用会话 ID 与事件 ID 组合定位。

| 方法和路径 | 参数 | 返回 |
| --- | --- | --- |
| GET `/api/catalog` | 可带 `If-None-Match` 请求头 | `{nodes, warnings}` 及 ETag，未变化返回 304。短时间内复用内存快照。 |
| GET `/api/session` | `id` | 单个会话的 `{events, note}`，按客户端的轮次和原始记录顺序。 |
| GET `/api/tool` | `id, event` | `{text}`，对应工具参数和结果。大段输出按需请求。 |
| GET `/api/image` | `id, path` | 本地光栅图片，可直接作为同源 img 地址，免自定义头。 |
| POST `/api/reveal` | `id, path` | 由用户点击触发，在 macOS 访达选中文件，成功返回 `{}`。 |

`403` 表示来源、访问位置或请求头受限，`404` 表示未找到，`503` 表示源暂不可读。错误详情可用时为 `{error}`。保留上一次阅读位置，等待下一轮刷新。

目录仅包含未归档且没有已知归档祖先的会话。服务端合并关系后统一过滤，详情、工具、图片和文件定位沿用同一可见目录。已隐藏的 ID 返回 404。收到新目录时应清除已不可用的选中节点与对照内容。判断依据见 [工程文档](ENGINEERING.md)。

## 会话对象

`id` 为客户端会话 UUID。`kind` 为 `gemini` 或 `codex`。`title, model, role, name, cwd` 分别是标题、模型、角色、昵称和路径基准。`started, updated, duration, status` 描述会话起点、最近记录、末轮时长和状态。`duration` 可为空。`status` 取 `running, completed, replied, interrupted, failed, unknown`。`revision` 用于发现详情变化。`note` 给出缺失、截断等说明，`activity` 为活动摘要。两端的 `archived` 标记由服务端用于过滤。Codex 另有 `agentPath, turnStarted, exec` 等字段。

`parent` 指向上级会话，`relation` 可为 `derived`（Gemini 派生）、`agent`（Gemini 子代理）、`delegate`（跨模型委派）、`spawn`（Codex 子代理）、`attached`（客户端附属对话）。`evidence` 是关联依据。可选的 `anchor` 指向父会话中触发本次操作的输入事件，`at` 为关联时间。仅按已有关系组装，切勿把所有 `input` 都当作本人原话。多个下级会话可以共享同一个 `anchor`。`cancellation` 为外层任务的取消时间和步骤号。

## 事件对象

必有 `id, kind, time, title, text, source`。`kind` 分为 `input` 输入、`answer` 正式答复、`progress` 公开进展、`handoff` 代理通信、`tool` 工具、`file` 文件和 `error` 异常。`source` 定位原始步骤或分页序号。可选的 `images` 为本地路径列表，`target, sender` 为相关会话，`status` 为单项状态。`text` 对输入和答复保留原文，对工具和文件为摘要。正文按不受信任的文本处理，保留 Markdown 的 HTML 禁用设置，禁止自动加载外部媒体。

`session-tree.js` 按 `parent` 组织可见目录，`app.js` 调用多个会话的详情并管理选择，`rounds.js` 按输入事件和 `anchor` 组装交接路径与快捷对照。`reader.js` 接收事件和所属 `node`。替换界面只需保留上述 HTTP 约定，无需导入 Python 模块。
