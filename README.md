# DSH 模型流修正

用于 `muse-spark` 与 `gpt-5.6-luna` 系列模型。部分适配器在文本块已完整返回后仍报告缺少终止事件，可能触发重复请求。此插件在 DSH 的 `llm/stream` 上识别这类错误。

**修正条件**包括已收到非空的完整文本块、没有待结束的块、未出现工具调用且请求未取消。仅识别特定 `TRANSPORT` 和 `STREAM_CLOSED` 错误。仅有推理、半截文本、工具参数、授权失败或其他网络错误会保留原有行为。完整文本块仍不能证明回答在语义上完整，请核对重要输出。

插件不发起网络请求，不更改数据训练授权。无效的正则会停用本次修正并提示检查配置。

## 安装与卸载

使用已有的 DSH、Node.js 与 npm。在此目录运行 `node manage.mjs install web`。Windows 也可运行 `.\install.ps1`，macOS 或 Linux 可运行 `sh install.sh`。默认在本地打包，安装后重启目标 DSH，再刷新网页。请保留 `.dsh-packages`，DSH 可能继续引用其中的文件。

用 `node manage.mjs upgrade web` 升级，用 `node manage.mjs remove web` 卸载。将 `web` 换为你的配置名。若未自动找到 DSH，请通过 `DSH_CLI` 指向本机已安装的命令行入口 `bin.js`。操作前备份目标配置与原安装包。回退可重新安装可信旧包，再按需恢复设置。

## 配置

`cordis.patch.yml` 中 `config` 两个字段：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `modelPattern` | `^(muse-spark\|gpt-5\.6-luna)` | 对模型 id 测试的正则；只修复匹配的模型 |
| `providers` | `[]` | provider 路由键白名单（如 `opencode-go`）；空 = 所有 provider 中匹配的模型 |

```yaml
- id: model-fix
  name: dsh-model-fix
  config:
    modelPattern: '^(muse-spark|gpt-5\.6-luna)'
    providers: []
```

只修 luna 可改为 `modelPattern: '^gpt-5\.6-luna'`；只想限定某个路由可加
`providers: [ 'opencode-go' ]`。

## 开发

```sh
pnpm install
pnpm verify    # typecheck + build + node --test
```

## 验证与署名

`npm test` 覆盖流式完成、异常、取消、工具调用与路由筛选。需要宿主提供的 `@deepseek-ai/schemastery` 或相应开发依赖。类型检查和构建分别运行 `npm run typecheck` 与 `npm run build`。

本维护版保留 [bitterSmilezzz/dsh-model-fix](https://github.com/bitterSmilezzz/dsh-model-fix) 的 MIT 署名与原仓库对 Luna 的增强。见 LICENSE。
