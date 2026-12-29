# 公式截图识别 (OCR) 完整配置教程

Zotero Side Notes **v2.0.0** 在公式助手（`Σ`）中内置了**截图识别（OCR）**功能，支持框选屏幕区域、粘贴截图（`Ctrl + V`）或拖入图片自动识别为 LaTeX，并直接填入 Word 式可视化公式编辑器进行微调。

> **按需预热设计**：打开 Zotero **不会**自动加载任何本地模型或发送 API 请求；只有当你**打开公式助手（新建或双击编辑公式）**时，才会按需后台预热当前配置好的本地服务。云端 API 不会发送预热请求，不浪费额度。

---

## 方案对比总览

| 方案 | 费用 | 网络 | 推荐硬件 / 场景 | 识别速度（热态） | 按需预热与回收 |
| --- | --- | --- | --- | --- | --- |
| **本地 Ollama**（`qwen2.5vl:7b`） | 免费 | 完全离线 | 有独立显卡（推荐 ≥ 8 GB 显存） | ~1 秒 | 打开公式助手时静默预热（`keep_alive: "5m"`，60 秒去重），闲置自动释放显存 |
| **本地 Pix2Text**（内置极速纯公式服务） | 免费 | 首次下载模型后离线 | 无独显 / 轻量 CPU 电脑 | ~0.7–1 秒 | 打开公式助手时自动启动，闲置 **5 分钟**或退出 Zotero 自动停止 |
| **云端 OpenAI 兼容 API**（如智谱免费 GLM-4V） | 免费额度 / 按量 | 需联网 | 不想安装任何本地环境 | ~1–3 秒 | 零预热请求，仅实际识别时调用 |
| **SimpleTex** | 免费额度 / 按量 | 需联网 | 专注学术公式识别的云端服务 | ~1–2 秒 | 零预热请求，仅实际识别时调用 |

---

## 方案一：本地 Ollama（推荐有独立显卡用户）

### 1. 安装 Ollama

- **Windows（PowerShell 一键安装）**：
  ```powershell
  winget install Ollama.Ollama
  ```
- 或前往官网下载安装：https://ollama.com/download

### 2. （可选）自定义模型存放目录（避免占满 C 盘）

默认情况下 Ollama 会将数 GB 的模型下载到 C 盘用户目录。如需改存到其他盘（例如 `D:\ollama\models`），在 **PowerShell** 中执行：

```powershell
[Environment]::SetEnvironmentVariable("OLLAMA_MODELS", "D:\ollama\models", "User")
```

> **重要**：设置完成后，必须**右键任务栏右下角 Ollama 图标彻底退出（Quit Ollama）再重新启动**，新目录才会生效。

### 3. 拉取视觉识别模型

打开新的 PowerShell 窗口执行：

```powershell
# 推荐（约 6 GB，精度高，RTX 3060/4060/5060 等独显推荐）
ollama pull qwen2.5vl:7b

# 低显存 / 轻量备选
ollama pull qwen2.5vl:3b
```

确认模型已就绪：

```powershell
ollama list
```

### 4. 在 Zotero 中配置

1. 打开 Zotero → **设置 → Side Notes → 公式识别**。
2. **识别服务**选择 **`OpenAI 兼容`**。
3. 在「快速填入」中点击预设 **`Ollama 本地`**，会自动填入：
   - **服务地址**：`http://127.0.0.1:11434/v1`
   - **视觉模型**：`qwen2.5vl:7b`（如使用 `3b` 请手动修改）
   - **API Key**：**留空即可**
4. 点击 **「测试连接」**。首次加载模型到显存可能需要几十秒（插件已为本地地址放宽至 120 秒超时）；热态识别通常在 1 秒左右完成。

> **工作原理说明**：插件在打开公式助手时会以 `POST http://127.0.0.1:11434/api/generate`（`prompt: ""`, `keep_alive: "5m"`）静默预热模型，并在 60 秒内去重；平时未打开公式助手时完全不占用显存。

---

## 方案二：本地 Pix2Text（免费轻量，无需 Conda）

插件已内置**极速纯公式托管服务**（只加载 `LatexOCR`），并修复了 Windows 下的 `output-md-root` 权限报错（`WinError 5`）。

### 1. 创建独立 Python 环境并安装

#### 方式 A：通用 Python `venv`（推荐，无需 Conda）

**Windows PowerShell**（可直接点击插件设置页中的「复制安装命令」按钮）：

```powershell
python -m venv "$HOME\pix2text-env"; & "$HOME\pix2text-env\Scripts\pip.exe" install -i https://pypi.tuna.tsinghua.edu.cn/simple "pix2text[serve]" "rapidocr>=3.9.1,<3.10"
```

**macOS / Linux**：

```bash
python3 -m venv "$HOME/pix2text-env"
"$HOME/pix2text-env/bin/pip" install -i https://pypi.tuna.tsinghua.edu.cn/simple "pix2text[serve]" "rapidocr>=3.9.1,<3.10"
```

#### 方式 B：使用 Conda（已有 Miniconda/Anaconda 用户）

```powershell
conda create -n p2t python=3.10 -y
conda activate p2t
pip install -i https://pypi.tuna.tsinghua.edu.cn/simple "pix2text[serve]" "rapidocr>=3.9.1,<3.10"
```

> **为什么要锁定 `"rapidocr>=3.9.1,<3.10"`？**
> `rapidocr 3.10+` 移除了 `cnstd` 依赖的 `resolve_model_key` 接口，会导致 `ImportError: cannot import name 'resolve_model_key'`。安装时锁定 `<3.10` 即可稳定运行。

### 2. 国内加速首次模型下载（可选）

如果首次启动拉取 Hugging Face 模型较慢，可在终端提前设置用户级环境变量并重启 Zotero：

```powershell
[Environment]::SetEnvironmentVariable("HF_ENDPOINT", "https://hf-mirror.com", "User")
```

### 3. 在 Zotero 中配置

1. 打开 Zotero → **设置 → Side Notes → 公式识别**。
2. **识别服务**选择 **`Pix2Text`**。
3. **服务地址**保持默认：`http://127.0.0.1:8503/pix2text`。
4. 点击 **「自动探测」**（若未找到，请手动填入虚拟环境下的 `p2t.exe` 或 `p2t` 完整路径，例如：`C:\Users\<用户名>\pix2text-env\Scripts\p2t.exe` 或 `C:\Users\<用户名>\miniconda3\envs\p2t\Scripts\p2t.exe`）。
5. 开启 **「自动启动本地服务」**。
6. 点击 **「启动服务」** 等待状态变为运行中，再点击 **「测试连接」** 验证（首次启动需下载模型，后续启动约 0.1–0.2 秒就绪、冷到首帧约 6–7 秒、热态识别约 0.7 秒）。

> **生命周期说明**：开启自动启动后，插件会在你**打开公式助手时按需启动并预热**，在**闲置 5 分钟**或**退出 Zotero** 时自动停止，平时不占后台资源。

---

## 方案三：云端 API（零本地部署）

### 选项 A：智谱免费 GLM-4V / OpenAI 兼容接口

1. 打开 Zotero → **设置 → Side Notes → 公式识别**。
2. **识别服务**选择 **`OpenAI 兼容`**。
3. 在「快速填入」中点击：
   - **`智谱免费 GLM-4V`**：自动填入 `https://open.bigmodel.cn/api/paas/v4` 和 `glm-4v-flash`；前往 [智谱开放平台](https://open.bigmodel.cn/) 申请 API Key 填入即可。
   - **`OpenAI`**：自动填入官方接口与 `gpt-4o-mini`；填入你的 API Key 或替换为你自己的兼容中转地址与视觉模型名。
4. 点击 **「测试连接」**（注意：测试连接会发送内置示例图，可能消耗一次额度）。

### 选项 B：SimpleTex

1. 前往 [SimpleTex 开放平台](https://simpletex.cn/) 获取 API Token。
2. 打开 Zotero → **设置 → Side Notes → 公式识别**，选择 **`SimpleTex`**。
3. 确认服务地址并填入 **SimpleTex Token**。
4. 点击 **「测试连接」** 验证。

---

## 日常使用方式

1. 在左侧伴读笔记工具栏点击 **`Σ`**（或使用快捷键）打开**公式助手**。
2. 使用以下任一方式输入公式图片：
   - 点击顶栏 **「截图识别」**，在屏幕上框选公式区域；
   - 按 `Ctrl + V` 直接粘贴剪贴板中的公式截图；
   - 将图片文件直接拖入公式助手窗口。
3. 识别结果会自动清理旧式粗体语法（如 `\mathrm{\bf r}` → `\mathbf{r}`）并填入公式助手。
4. 直接在上方**可视化预览区**单击任意位置放置光标进行修改，或双击公式项扩选/删除，亦可直接插入顶栏快捷符号与结构模板。
5. 按 `Ctrl + Enter` 或点击「插入笔记」写入当前笔记。

---

## 常见问题排查（FAQ）

### 1. 点击「测试连接」提示 `识别超时，请稍后重试`
- **本地 Ollama**：首次加载 `qwen2.5vl:7b` 需要将 6 GB 模型读入显存，可能较慢。确认 `ollama list` 能看到模型且显卡驱动正常；若显存较小，可改用 `qwen2.5vl:3b`。
- **本地 Pix2Text**：首次运行正在下载模型权重。建议设置 `HF_ENDPOINT=https://hf-mirror.com` 后重启 Zotero，或先在终端手动启动一次等待模型下载完成。

### 2. Pix2Text 报错 `ImportError: cannot import name 'resolve_model_key'`
环境中安装了不兼容的 `rapidocr 3.10+`。激活对应虚拟环境后降级即可：
```powershell
pip install "rapidocr>=3.9.1,<3.10"
```

### 3. 修改了 `OLLAMA_MODELS` 后，模型还是下载到了 C 盘
Windows 用户环境变量修改后，**已运行的进程不会自动读取新值**。请彻底退出任务栏托盘中的 Ollama，并重新打开终端再执行 `ollama pull`。

### 4. 如何彻底卸载本地模型或环境？
- **Ollama**：删除环境变量指向的模型目录（如 `D:\ollama\models`），或在终端运行 `ollama rm qwen2.5vl:7b`。
- **Pix2Text**：直接删除创建的虚拟环境目录（如 `$HOME\pix2text-env`）或执行 `conda env remove -n p2t`。
- **插件本身**：在 Zotero 插件管理器中禁用或卸载 Zotero Side Notes 即可，插件会自动清理本地偏好设置且不改动任何文献与笔记数据。

### 5. 隐私与安全提示
API Key 与各服务独立配置（`formulaOcrProfiles`）均保存在本机 Zotero 偏好设置中（未加密），仅在识别请求时发送给你选定的服务地址；使用本地 Ollama 或 Pix2Text 时，图片**完全不会离开本机**。
