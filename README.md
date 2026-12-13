# DSH 组件管理器

在 DeepSeek Harness 里，用对话做自己的工具。打开时整页使用，想改功能就从侧栏接着聊。

[下载 v0.1.0 插件](https://github.com/kafnosake/dsh-component-sessions/releases/download/v0.1.0/dsh-component-sessions-0.1.0.tgz) · [完整视频 · 1080p 有声版](https://github.com/kafnosake/dsh-component-sessions/releases/download/v0.1.0/dsh-component-sessions-demo.mp4) · [使用指南](docs/guide.md)

[![演示从对话创建「山色」、将画廊移到组件管理器，再从侧栏加入星夜主题](docs/demo.webp)](https://github.com/kafnosake/dsh-component-sessions/releases/download/v0.1.0/dsh-component-sessions-demo.mp4)

*43 秒，点击动图下载有声版。画面采自隔离的 DSH 实例，模型回复由本地脚本模拟。创建文件、加载组件、移动入口和修改功能都在 DSH 中完成。*

## 试一遍视频里的操作

1. **用对话创建组件**。点左侧「组件」旁的 ＋，输入「做一个叫『山色』的壁纸组件，可以切换晨雾和落日」。生成后就能点按钮切换风景。已有对话也可以从「…」选择「将此会话变成组件」。
2. **把其他插件的顶栏入口移到左侧**。在「插件 → 组件管理器」里找到画廊，点「接入组件管理器」。普通会话的顶栏和「…」里都不再列出画廊。从左侧打开时才显示它。原插件保留，随时可以解除管理。
3. **边用边改**。打开「山色」，点顶部「对话」，让侧栏里的模型「加一个星夜主题，让流星划过天空」。右边的组件可以继续操作。更新后点「星夜」看效果，点「山色」收起对话。

想看看成品，可以直接打开示例文件 [山色](examples/shanse.html)。对话生成的组件还能从「… → 导出插件包」分享给其他 DSH 用户，安装者无需安装组件管理器。

## 安装

从 [Releases](https://github.com/kafnosake/dsh-component-sessions/releases/tag/v0.1.0) 下载 `dsh-component-sessions-0.1.0.tgz`。在 DSH 的「插件 → 添加插件」中安装这个本地包。按 DSH 提示重新加载后，左侧工作区上方会出现「组件」。

已在 Windows 上用 DSH Web `0.3.0-rc.1` 和画廊插件 `dsh-image-gen 0.12.7` 测试。创建和修改需要能使用文件工具的模型。第三方页面可以单独接入，修改时使用开发副本，应用到原插件前需另行确认。

## 移出、删除和卸载

| 「…」里的操作 | 对象 | 确认后 |
| --- | --- | --- |
| 移出组件管理器 | 其他插件带来的页面，如画廊 | 恢复原入口。插件、开发副本和对话都保留。 |
| 删除组件 | 由组件管理器创建或从会话转换的组件 | 删除组件文件并卸载对应的独立插件。专属对话归档，原项目会话保留。 |
| 卸载独立组件 | 从独立安装包接入的组件 | 卸载该组件的插件并清除本机组件文件。已导出的包保留。 |

只想暂时收起来，选「归档」。点「组件」旁的历史图标就能恢复。

## 开发

在源码目录运行 `npm ci`、`npm test`、`npm run build` 和 `npm pack`。详见[组件接口与本地测试](docs/guide.md)。

交互设计源于 [Ensoul](https://github.com/kafnosake/Ensoul) 的「面板即组件」。本项目是独立的社区插件，采用 [MIT 许可证](LICENSE)。
