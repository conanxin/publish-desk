-- 发布台账。用 Notion 连接器的 notion-create-database 建，数据库标题写“发布台账”。
-- 列名和选项名不要改，发布台靠它们读写。改了“主题”“体裁”的选项，src/config.js 里也要跟着改。
CREATE TABLE (
  "稿件" TITLE,
  "稿件状态" SELECT('收件':gray, '已解读':purple, '翻译中':blue, '待校':orange, '已定稿':green, '存档':brown),
  "值不值得译" SELECT('值得译':red, '可译可不译':yellow, '不必译':gray),
  "一句话" RICH_TEXT,
  "原文链接" URL,
  "主题" SELECT('AI':blue, '科学与技术':purple, '思想与政治':red, '文学':pink, '书单片单':orange, '艺术':yellow, '商业':green, '人生与社会':brown),
  "体裁" SELECT('访谈':blue, '书评':purple, '书单':orange, '演讲':green, '文章':gray, '随笔':yellow, '评论':red, '书信':pink, '图文':brown, '长文':default),
  "公众号状态" SELECT('要发':yellow, '已发布':green, '不发':gray),
  "公众号日期" DATE,
  "公众号链接" URL,
  "Medium 状态" SELECT('要发':yellow, '已发布':green, '不发':gray),
  "Medium 日期" DATE,
  "Medium 链接" URL,
  "Substack 状态" SELECT('要发':yellow, '已发布':green, '不发':gray),
  "Substack 日期" DATE,
  "Substack 链接" URL,
  "还差什么" MULTI_SELECT('补 AI 说明':pink, '后台插视频':purple, '补图片':blue),
  "AI 说明" SELECT('未定':gray, '已写明':green, '没有写明':red),
  "排版文件在哪" SELECT('台账':red),
  "译稿页" URL,
  "备注" RICH_TEXT,
  "序号" NUMBER
)
-- 视图。这一个要建，发布台从它读整张表，网址填进 src/config.js 的 view：
--   发布台读取用，别加筛选：表格，不加筛选，按序号倒序
-- 下面几个可有可无，只为在 Notion 里看着方便：
--   手上的稿子：稿件状态是 收件、已解读、翻译中、待校，或者任一平台是 要发
--   存档：稿件状态是 存档
--   已发布：任一平台是 已发布
--   全部稿件：按序号倒序
