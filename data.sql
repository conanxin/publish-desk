-- 发布数据。记阅读数用，不要也行，别的功能不受影响。用 Notion 连接器的 notion-create-database 建，数据库标题写“发布数据”。
-- 列名和选项名不要改，发布台靠它们读写。
CREATE TABLE (
  "标题" TITLE,
  "平台" SELECT('公众号':red, 'Medium':gray, 'Substack':orange),
  "发布日期" DATE,
  "阅读" NUMBER,
  "读完率" NUMBER FORMAT 'percent',
  "分享" NUMBER,
  "收藏或点赞" NUMBER,
  "新增关注" NUMBER,
  "记录日期" DATE,
  "口径" RICH_TEXT,
  "文章链接" URL,
  "台账那一行" URL
)
-- 视图。这一个要建，发布台从它读整张表：
--   发布台读取用，别加筛选：表格，不加筛选，按记录日期倒序
-- 建好以后，把数据源 ID、这个视图的网址和整张表的网址，填进 src/config.js 的 data。
