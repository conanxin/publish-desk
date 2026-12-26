// 翻页：一屏放得下几篇，一页就放几篇。这里只管算，量和画在 desk.js

// 把排好的行装进一页一页里。units 是从上到下的每一行：
//   h 占多高，y 在哪条线上（两栏时左右两篇在同一条线上），s 属于哪一组，head 这一组的组名占多高
// 返回每一页有哪几行、一共多高。组名跟着走：一组断到下一页，那一页也要算上组名的高度
export function split(units, room) {
  const pages = [];
  let page = null,
    last = null;
  units.forEach((u, i) => {
    const same = page && last.s === u.s,
      cost = same && last.y === u.y ? 0 : u.h + (same ? 0 : u.head);
    if (!page || (cost && page.h + cost > room + 0.5)) pages.push((page = { rows: [], h: u.h + u.head }));
    else page.h += cost;
    page.rows.push(i);
    last = u;
  });
  return pages;
}

// 页码最多七格，位置不跳：头尾总在，中间是现在这一页和它的左右，-1 是省略号
export function numbers(n, at) {
  const run = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  if (n <= 7) return run(0, n - 1);
  if (at < 4) return [...run(0, 4), -1, n - 1];
  if (at > n - 5) return [0, -1, ...run(n - 5, n - 1)];
  return [0, -1, at - 1, at, at + 1, -1, n - 1];
}
