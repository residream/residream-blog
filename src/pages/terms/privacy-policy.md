---
layout: '@/layouts/IndividualPage.astro'

title: 'Privacy Policy'
description: '最后更新：2026-12-12'
language: 'zh-CN'
back: '/terms'
---

博客主站以静态页面提供内容。下文说明主站及相关服务在你访问或使用时会处理哪些数据。

## 服务器日志

站点托管于阿里云 ECS，并经 Cloudflare 代理分发。Web 服务器按常规记录访问日志，包含 IP 地址、访问时间、请求路径与 User Agent，用于故障排查和安全审计。

由于流量经 Cloudflare 中转，Cloudflare 会处理你的 IP 地址与请求信息，其数据处理遵循 [Cloudflare 隐私政策](https://www.cloudflare.com/privacypolicy/)。

## 评论

本站使用 [Waline](https://waline.js.org) 承载评论。发表评论时会记录：

- 昵称、邮箱、网址（由你自行填写）
- IP 地址与 User Agent
- 评论内容及所在页面

邮箱用于在收到回复时通知你，并会经哈希处理后用于获取 Gravatar 头像。文章页显示的阅读量同样由 Waline 记录，只保存路径与计数，不关联到具体个人。

评论框会在浏览器的本地存储中保存你填写过的昵称、邮箱和网址，以及表情、点赞等状态，方便下次使用；清除本站的网站数据即可删除。

## 访问统计

本站使用自建的 [Counterscale](https://github.com/benvinegar/counterscale) 统计访问情况，部署在 Cloudflare Workers 上。记录的内容为：

- 站点域名与页面路径
- 来源页面（referrer）
- 国家/地区
- 浏览器名称与版本、设备类型与型号、User Agent
- URL 中的 `utm_*` 系列参数（若有）
- 是否为新访客、新会话，以及跳出情况

Counterscale 不使用 Cookie，也不在你的浏览器中写入存储。

数据存于 Cloudflare Analytics Engine，**90 天后自动删除**。

统计看板是公开的，任何人都可以查看：<https://stats.residream.com>

## 云剪贴板

云剪贴板提供免登录的临时传输，只在你主动粘贴时读取系统剪贴板。你也可以输入文字、选择或拖入文件。浏览器在发送前加密正文、文件名、文件类型和文件内容。服务端保存密文、记录编号、大小、时间和置顶状态，并处理连接信息。为限制频繁请求，服务端会将 IP 地址与操作类型、时间段一起计算哈希，短期保存该值和请求次数。

输入 8 位传输码后，需要发送方核对设备并同意。传输码最多有效 2 分钟，同意一次即失效。服务端临时保存传输码的哈希、配对公钥和加密邀请等信息。扫码或打开完整邀请链接可以跳过设备确认，二维码和链接含有密钥，请只分享给信任的人。设置了房间密码时，接收方还需在浏览器中输入密码，密码不会上传。

当前标签页在 `sessionStorage` 中保留邀请信息，退出房间时清除。房间成员都能查看、添加和删除内容，也能解散房间。房间默认在 1 小时后到期，也可选择 10 分钟或 24 小时。到期或解散后，服务端停止提供内容，存储中的数据随后分批清理。其他成员已保存的副本不会随之删除。

## 外观偏好

你选择的外观（跟随系统、浅色或深色）保存在浏览器的本地存储和名为 `residream-theme` 的 Cookie 中。这个 Cookie 作用于 residream.com 及其子站，让博客、访问统计、网站状态、云剪贴板和在线工具显示相同的外观。浏览器访问这些站点时会随请求带上它，但它只记录外观选择，不包含任何身份信息。

## 第三方资源

页面会从以下第三方加载资源，它们可能因此获知你的 IP 与 User Agent：

- 语录接口 一言（hitokoto），用于中文首页底部的随机句子
- 语录接口 DummyJSON，用于英文首页底部的随机句子
- GitHub 头像服务（avatars.githubusercontent.com），用于文章中 GitHub 项目卡片的头像
- GitHub 贡献图服务 ghchart（ghchart.rshah.org），用于 Projects 页的贡献图
- Giphy，用于评论框的 GIF 搜索，以及加载评论中来自该服务的图片

这些服务的数据处理遵循各自的隐私政策。About 页展示的 GitHub、Bilibili、Steam 等平台公开数字由本站服务器定期获取，展示这些数字不需要你的浏览器直接访问上述平台。

## 联系方式

如需查询、更正或删除你在本站留下的数据，可通过 <me@residream.dev> 联系我。
