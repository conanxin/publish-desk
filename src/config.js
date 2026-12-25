// 装到自己名下时，只改这个文件。ID 都是 Notion 网址里那一串 32 位的字母和数字。
export default {
  // 发布台账：数据源 ID，和整张表的网址
  ledger: '',
  ledgerURL: '',
  // 台账里“发布台读取用，别加筛选”那个视图的网址，整张表从它读。空着就改用按行查询，那种查询 Notion 每小时有总量
  view: '',
  // “翻译规则与固定译名”那一页。空着就用 translate.js 里带的一份
  rules: '',
  // “复制翻译指令”里附上的排版规则页，没有就空着
  layout: '',
  // 三个平台写稿的地方。Substack 换成你自己的网址
  open: { gz: 'https://mp.weixin.qq.com/', md: 'https://medium.com/new-story', ss: 'https://substack.com/home' },
  // 写给谁看。解读时拿它判断值不值得译
  reader: '在公众号、Medium 和 Substack 上读长文的中文读者，关心文学、艺术、思想、科技',
  // 要和台账里“主题”“体裁”两列的选项一致
  topics: ['AI', '科学与技术', '思想与政治', '文学', '书单片单', '艺术', '商业', '人生与社会'],
  kinds: ['访谈', '书评', '书单', '演讲', '文章', '随笔', '评论', '书信', '图文', '长文'],
  // 任何稿子都照用的译名。规则页里也能加
  fixed: [{ s: 'Edward Hopper', z: '爱德华·霍珀' }],
};
