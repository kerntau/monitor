<div align="center">

# Glass Monitor

为 Komari 和 Monitor 提供公开状态页。按地区筛选节点，查看实时网速、延迟和月均支出。

[![最新版本](https://img.shields.io/github/v/release/kerntau/monitor?style=flat-square)](https://github.com/kerntau/monitor/releases/latest)
[![构建检查](https://github.com/kerntau/monitor/actions/workflows/ci.yml/badge.svg)](https://github.com/kerntau/monitor/actions/workflows/ci.yml)
[![许可](https://img.shields.io/badge/License-MIT-5f8a52?style=flat-square)](LICENSE)

[安装主题](#安装主题) · [主题设置](#主题设置) · [本地开发](#本地开发) · [许可与致谢](#许可与致谢)

</div>

## 安装主题

两个平台使用不同的安装包。上传前请核对文件名，保留压缩包原样。

| 使用的平台 | 安装包 | 获取方式 |
| --- | --- | --- |
| Komari | `glass-theme.zip` | [下载最新发布包](https://github.com/kerntau/monitor/releases/latest/download/glass-theme.zip)，在 Komari 后台导入主题，启用 **Glass Monitor**。 |
| Monitor | `theme.tar.gz` | [下载最新发布包](https://github.com/kerntau/monitor/releases/latest/download/theme.tar.gz)，在 Monitor 后台的主题页上传并启用。 |

GitHub 自动生成的 `Source code` 压缩包只包含源码。若要自行打包，请使用 Node.js 24，在仓库根目录执行以下命令。

```sh
npm ci
npm run build
node scripts/pack.mjs
node scripts/pack-komari.mjs
```

以上命令生成 `theme.tar.gz`、`theme.tar.gz.sha256` 和 `glass-theme.zip`。`npm run pack` 包含构建与 Komari 打包。

## 主题设置

主题标识为 `glass`。Komari 和 Monitor 的设置分别定义在 [komari-theme.json](komari-theme.json) 和 [theme.json](theme.json)。

| 功能 | 使用方法 |
| --- | --- |
| 总览与地区 | 查看在线数量、网速、流量和最近到期的节点。点击地球仪或地区标签筛选，点击筛选标签取消。 |
| 节点列表 | 在工具栏搜索、排序或切换卡片和列表。进入节点详情后可查看资源曲线和网络延迟。 |
| 三网延迟 | 先在后台配置延迟探测任务。主题优先匹配电信、联通、移动，未匹配时取前三个。也可在“显示的探测点”中按顺序填写任务名，用英文逗号分隔。时间范围可选 1、6 或 24 小时。 |
| 价格与汇率 | 设置人民币或美元为主要货币，查看月均支出与剩余价值。开启实时汇率会由浏览器请求外部汇率服务，关闭后使用内置参考汇率。 |
| 明暗外观 | 默认跟随系统。点击页首按钮切换浅色或深色，浏览器会记住选择。 |
| 公告与页脚 | 在主题设置中填写文字，留空即可隐藏。 |

如果首页能打开却没有数据，请检查反向代理是否把 `/api/` 转到对应后端，并支持 WebSocket。直接访问 `/node/{id}` 时，服务器也需能返回主题入口页。静态资源使用 `/assets/`、`/flags/` 和 `/boot.js` 等根路径。

## 本地开发

安装依赖后，执行 `npm run demo` 并打开终端显示的地址。演示模式使用模拟节点，无需连接真实后端。

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 代理到本机 `http://127.0.0.1:9911`。可通过环境变量 `MONITOR_HUB` 指定其他后端。 |
| `npm run lint` | 使用 Oxlint 检查代码。 |
| `npm test` | 运行格式化、接口、费用、地球仪、筛选、延迟与流量测试。 |
| `npm run build` | 执行 TypeScript 检查并将静态站点构建到 `dist/`。 |

## 许可与致谢

本项目沿用 [MIT 许可](LICENSE)。主题基于 [monitor-theme-default](https://github.com/monitor-probe/monitor-theme-default) 与 [Glyphscape](https://github.com/Ethan2258/monitor-theme-Glyphscape) 演进。字体、图标、地理数据及其他来源见[第三方声明](THIRD_PARTY_NOTICES.md)。
