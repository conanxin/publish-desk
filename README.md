# 发布台 publish-desk

一个人用的外刊翻译和发布工作台。贴一条链接，先读一份解读，再决定译不译。译完对读、排版，逐项复制到公众号、Medium、Substack。不想发的就存档。稿子全部存在你自己的 Notion 里。

它没有服务器，是一个在 Claude 里打开的网页（artifact）。界面只有中文。

> A one-person desk for reading foreign articles, translating them into Chinese and laying them out for WeChat, Medium and Substack. It runs as a Claude artifact on your own Notion, Firecrawl and Claude connections. The interface is in Chinese only.

![解读：先说清取全没有、讲了什么、值不值得译](docs/1-read.png)

图里的文章和人名都是虚构的。

## 它怎么干活

| 步骤 | 你做什么 | 它做什么 |
| --- | --- | --- |
| 1 解读 | 贴链接、贴全文，或者拖进 PDF、长截图 | 取原文，说清取全没有，写一份解读，然后停下 |
| 2 对读 | 点“翻译全文”，回来看标出来的几处 | 定译名和关键词，分段翻译，自己补丢了的链接，再换一个模型逐段核对 |
| 3 发布 | 选平台，逐项复制，发完点“记为已发布” | 拟标题和摘要，放好配图，出三个平台的版本 |
| 存档 | 任何一步都能点“存档” | 稿子离开手上的清单，内容都留着 |
| 排期 | 每周看一次草案，换一篇、改日子，点“就这么排” | 按规则排出下一周哪天发哪篇、发到哪里、为什么。点了才写进台账 |
| 发稿那天 | 打开页面，点“复制”，去平台粘贴，发好把文章链接贴回来 | 要发的那篇已经摆好：平台选对，译稿取来，没有摘要的拟好一段。链接一贴上就记账 |
| 找一篇稿子 | 点页码翻，点一类看一类，或者搜名字 | 一屏一页，屏幕放得下几篇就放几篇。能再发的旧稿按适不适合分好类，全部稿子能只看一个主题 |
| 阅读数据 | 过一阵，把平台后台导出的表格拖进来，看一眼对得对不对，点“记下来” | 对上台账里的稿子，算出哪篇、哪类读的人多，草案让读的人多的先发。台账里空着的发布日期和链接一起补上 |

它不会自动群发，每个平台最后一下都由人点。

![对读：左边原文，右边译文，核对出来的错直接给改法](docs/2-compare.png)

![发布：标题、正文、摘要、封面逐项复制](docs/3-publish.png)

![排期：一周的草案，每篇写着为什么，点了才写进台账](docs/4-plan.png)

![发稿那天：打开页面，要发的那篇已经摆好](docs/6-day.png)

![找稿子：一屏一页，能再发的旧稿分好类，点一类看一类](docs/7-list.png)

![阅读数据：哪篇、哪类读的人多](docs/5-readers.png)

## 装一份自己的

要有一个能用 artifact 和连接器的 Claude 账号，并且连上 Notion。Firecrawl 可以不连，不连就不能贴链接取文，贴全文、PDF 和截图照常能用。

1. 在这个页面点 **Code → Download ZIP**。
2. 把压缩包拖进 Claude 的对话，发这段话：

```
请按压缩包里的 README 装一份“发布台”：

1. 在我的 Notion 里建两个数据库，结构照 ledger.sql 和 data.sql，视图照各自文件末尾的说明。
2. 在 Notion 里建一页“翻译规则与固定译名”，内容用 rules.md。
3. 把两张表的数据源 ID、网址、“发布台读取用，别加筛选”视图的网址，和规则页的 ID，填进 src/config.js。Substack 写作页的网址问我。
4. 用 src 里的全部文件建一个只给我看的 artifact，入口是 index.html，按 capabilities.json 声明能力。
5. 建好后告诉我怎么打开，再带我收一篇试试。

除了 src/config.js，别的代码不要改。两张表的列名和选项名也不要改。
```

3. 第一次打开时，会依次问能不能用 Notion、Firecrawl 和 Claude，都点 Allow。连接器的名字要和 capabilities.json 里写的一样。

这套装法还没有第二个人照着走过，卡住了请开 issue。

## 每天的提醒，可以不建

发布台自己不会提醒。想在要发的那天早上收到推送，把下面这段话发给 Claude，方括号里换成你自己的：

```
请建一个定时任务，每天早上 8 点 45 分跑一次，只读，不改任何东西：

1. 取今天的日期，时区用 [你的时区]。
2. 用 Notion 连接器读“发布台账”，数据源 ID 是 [src/config.js 里的 ledger]。只取公众号、Medium、Substack 三个平台里有一个状态是“要发”的行，看那个平台的日期。
3. 日期是今天的，写“今天要发：稿件名，发到哪个平台”。过了日子不超过 3 天的，写“还没发：稿件名，原定几月几日”。
4. 有这两种就推送到手机，末尾附上发布台的链接 [你的 artifact 链接]。都没有，只写“今天没有要发的”，不推送。读不到台账也要说。

不要发布任何内容，不要改台账，不要新建页面。
```

## 改成你自己的

| 想改什么 | 在哪里改 |
| --- | --- |
| 写给谁看、主题、体裁 | src/config.js。主题和体裁要和台账里的选项一样 |
| 翻译和排版要求、固定译名 | Notion 里的规则页，改完刷新就生效 |
| 公众号的样式 | src/wechat-template.html |
| 解读写哪些项目 | src/read.js 里的 viewPrompt |
| 一周排几篇、排在周几、哪类稿子适合哪里 | src/config.js 里的 plan |
| 哪篇旧稿适合再发，谁先谁后 | 在 Notion 里建一页，放一张表，列名用“稿件、Medium、Substack、为什么、正文在哪、以前发过”。稿件那一格链到台账里的那一行，Medium 那一格写“适合”“可以”“不急”或“不发”，排在前面的先发。把这一页的 ID 填进 plan.page。不建也能用，只按体裁和主题排 |

## 文件

| 文件 | 管什么 |
| --- | --- |
| src/index.html | 页面骨架和样式 |
| src/config.js | 你自己的设置，安装时只改它 |
| src/desk.js | 清单、发布、存档、删除、撤销，和台账来往 |
| src/pager.js | 一页放几篇、页码怎么排 |
| src/work.js | 解读和对读两步，从原文到排好的稿子 |
| src/source.js | 取原文：网页、粘贴、PDF、长截图 |
| src/read.js | 解读的指令和结果 |
| src/translate.js | 译名、翻译、核对、排版的指令和检查 |
| src/pics.js | 挑图、认图注、放图 |
| src/plan.js | 哪篇适合发到哪里，一周怎么排 |
| src/readers.js | “阅读数据”那一页：收一份、对上稿子、存下来 |
| src/stats.js | 认列、对稿、算平常值和哪类读的人多 |
| src/sheet.js | 读 .xls、.xlsx、CSV 和网页上复制来的表 |
| src/page.js | 每篇稿子在 Notion 里的页面怎么写 |
| src/marks.js | 排版标记，转成 Medium 和 Substack 的版式 |
| src/wechat-template.html | 公众号排版模板，单独打开也能用 |
| src/pdf.min.mjs、src/pdf.worker.min.mjs | 读 PDF，来自 pdf.js |
| ledger.sql | 台账的结构 |
| data.sql | 阅读数据那张表的结构，可以不建 |
| rules.md | 翻译规则页的内容 |
| capabilities.json | 建 artifact 时要声明的能力 |

测试用到了别人的文章，没有放进仓库。

## 数据在哪里

- 解读、译文、原文、配图和排版稿：存在你的 Notion 台账，每篇一行。
- 阅读数：存在你的 Notion“发布数据”表。表格在浏览器里读，不发给别人；截图、没有表格的文字，和对不上名字的标题，会发给 Claude 认。
- 贴进来的网址：发给 Firecrawl 取正文。
- 文章内容：发给 Claude，用量算在你自己的账号里。

## 做不到的

- 不能替你点发布。
- 有些网站取不到，要自己全选粘贴、存成 PDF，或者截图。
- 网页用代码画的图取不到，会留一个空位，要截图补上，或者拿掉。
- 解读、译文和代拟的摘要都由 Claude 写成，没有逐条查证，发之前要通读一遍。
- 阅读数不会自己来。要从平台后台导出表格，或者全选复制、截图，再放进来。公众号的导出表只在本机照着公开的列名做过测试，真的那份还没有见过。
- 不判断转载和翻译授权，只替你记着原文链接。

## 更新

见 [CHANGELOG.md](CHANGELOG.md)。

## 许可

代码用 MIT 许可，全文见 [LICENSE](LICENSE)。用到的别人的东西见 [THIRD-PARTY.md](THIRD-PARTY.md)。
