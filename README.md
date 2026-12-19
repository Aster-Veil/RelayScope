# RelayScope

**在 Mac 上追踪 Gemini 交给 Codex 的任务，逐轮对照委派词与原始答复。**

RelayScope 从 Google Antigravity 和 OpenAI Codex 已有的本机记录中还原协作过程。打开一条任务，就能沿着交接路径查看用户原话、派生对话、Codex 收到的指令、子代理执行记录和 Gemini 的后续答复。

[快速启动](#快速启动) · [使用指南](GUIDE.md) · [工程文档](ENGINEERING.md) · [前端接口](API.md) · [界面规范](DESIGN.md)

![RelayScope 的会话树、交接路径和 Codex 原始答复阅读区](assets/readme/workspace.png)

*本文截图取自实际界面，会话和数据均为虚构示例。*

## 一次委派，三种对照

假设你问 Gemini「周末客流比工作日少多少？」它把任务交给了 Codex。工作日与周末的天数不同，比较日均值和比较总量会得出不同结论。你可以沿着原文检查这个口径是在哪一步确定的。

| 你想核对什么 | 打开哪个视图 | 两边分别显示什么 |
| --- | --- | --- |
| 最初的问题如何被改写 | 对照启动词 | 上级输入与派生对话的启动文本 |
| Codex 收到了哪些具体要求 | 对照需求 | 用户输入与实际委派词 |
| 汇总时保留了哪些条件 | 对照答复 | Codex 原始答复与同轮 Gemini 后续答复 |

![并排对照示例，左侧是 Codex 的计算过程和样本条件，右侧是 Gemini 的简短答复](assets/readme/compare.png)

同一轮可以切换不同委派。快捷对照仅在有对应记录时出现，也可以手动跨轮选择两份原文。RelayScope 不自动判定需求是否偏移或结论是否被采纳。

## 快速启动

需要 **macOS、Python 3.9 或更高版本**，以及支持 JSON 函数的 SQLite。运行时使用 Python 标准库和仓库内置的前端资源，无需安装 npm 或 pip 依赖，也无需模型密钥。

```sh
git clone https://github.com/Aster-Veil/RelayScope.git
cd RelayScope
python3 -B -m backend.server --open
```

也可以下载 ZIP，解压后在项目目录运行最后一行命令。日常使用可在访达双击 **RelayScope.command**。浏览器会打开 [127.0.0.1:4765](http://127.0.0.1:4765/)。保留终端窗口，按 **Control + C** 停止服务。端口占用时可在启动命令末尾加 `--port 4766`。

### 第一次打开

1. 按 **⌘ K** 搜索会话，或切到「协作」查看带有下级任务的对话。归档节点及其已知后代会自动隐藏。
2. 在顶栏切换轮次，点击交接路径上的任一阶段阅读原文。按 **⌘ F** 搜索正文，工具栏可切换 Markdown 源文、复制或专注阅读。
3. 查看运行中的任务时，页面约每 3 秒检查一次更新。底栏可展开工具调用、文件操作、代理通信和异常。手动选择记录会暂停跟随，点击「实时进展」恢复。

## 兼容性与隐私

- **Antigravity** 读取 `~/.gemini/antigravity/` 下的会话日志、任务回执和归档标记。派生会话首条输入的来源会结合父会话的创建回执判断。
- **Codex** 当前适配 `~/.codex/` 下的 `state_5.sqlite` 和 `thread_history_1.sqlite` 分页记录。委派依靠会话 ID 关联。仅有旧版 JSONL 文件、日志尚未入库或客户端变更表结构时，部分记录可能缺失。
- **本地只读**。程序不启动模型、不写回客户端、不上传对话。首次打开没有数据时，请先确认当前系统用户下有上述记录。演示会话不会出现在本地列表中。
- **仅供本机使用**。服务绑定 `127.0.0.1`，没有账号隔离。本地图片和访达定位功能可访问用户主目录及 `/private/tmp` 内的文件。请勿转发端口。反馈问题时请使用合成样例，避免公开原始日志、数据库、密钥或真实对话截图。

## 开发

后端位于 [backend/](backend/)，前端位于 [frontend/](frontend/)。修改静态文件后刷新页面即可。换肤从 [theme.css](frontend/theme.css) 入手。解析逻辑、关联依据和验证步骤见[工程文档](ENGINEERING.md)。

```sh
python3 -B -m unittest discover -s tests -v
node --test tests/rounds.test.mjs
```

第二行仅用于前端测试，需 Node.js 22.7 或更高版本。测试使用合成数据。

前端随附 [markdown-it](frontend/vendor/markdown-it.LICENSE)、[KaTeX](frontend/vendor/KaTeX.LICENSE) 和 [Prism](frontend/vendor/Prism.LICENSE)，各自的许可文本保留在 [frontend/vendor/](frontend/vendor/)。
