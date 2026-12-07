const images = '/images/';
export const demoListings = [
  { identity: 'sony-us', title: 'Sony WH-1000XM5', store: 'Amazon', seller: 'Amazon', market: 'US', currency: 'USD', amount: 29800, image: images + 'headphones.webp', url: 'https://www.amazon.com/dp/B09XS7JWHH', target: 28500, history: [370, 368, 371, 352, 356, 339, 342, 323, 329, 311, 315, 298] },
  { identity: 'switch-jp', title: 'Nintendo Switch OLED', store: 'Rakuten', seller: 'Rakuten', market: 'JP', currency: 'JPY', amount: 34800, image: images + 'console.webp', url: 'https://search.rakuten.co.jp/search/mall/Nintendo+Switch+OLED/', target: 34800, history: [38900, 39000, 37400, 37700, 36300, 36500, 35500, 36200, 34900, 35200, 34400, 34800] },
  { identity: 'fuji-hk', title: 'Fujifilm X100VI', store: 'Fortress', seller: 'Fortress', market: 'HK', currency: 'HKD', amount: 1299000, image: images + 'camera.webp', url: 'https://www.fortress.com.hk/en/search?q=X100VI', target: null, history: [12690, 12300, 12480, 12390, 12700, 12550, 12780, 12700, 13100, 12850, 12950, 12990] },
  { identity: 'shoe-cn', title: 'New Balance 327', store: 'Taobao', market: 'CN', currency: 'CNY', amount: 52900, image: images + 'sneaker.webp', url: 'https://s.taobao.com/search?q=New+Balance+327', target: null, history: [699, 669, 649, 659, 629, 590, 569, 570, 549, 549, 529, 529] },
  { identity: 'sony-jp', title: 'Sony WH-1000XM5', store: 'Rakuten', market: 'JP', currency: 'JPY', amount: 42900, image: images + 'headphones.webp', url: 'https://search.rakuten.co.jp/search/mall/WH-1000XM5/', history: [46700, 45900, 42900] },
  { identity: 'sony-hk', title: 'Sony WH-1000XM5', store: 'Fortress', market: 'HK', currency: 'HKD', amount: 249900, image: images + 'headphones.webp', url: 'https://www.fortress.com.hk/en/search?q=WH-1000XM5', history: [2799, 2599, 2499] },
  { identity: 'sony-cn', title: 'Sony WH-1000XM5', store: 'JD.com', market: 'CN', currency: 'CNY', amount: 209900, image: images + 'headphones.webp', url: 'https://search.jd.com/Search?keyword=WH-1000XM5', history: [2299, 2199, 2099] },
  { identity: 'dryer-cn', title: 'Dyson Supersonic', store: 'Pinduoduo', market: 'CN', currency: 'CNY', amount: 219900, image: images + 'dryer.webp', url: 'https://www.pinduoduo.com/', history: [2499, 2399, 2199] },
  { identity: 'watch-us', title: 'Apple Watch Ultra 2', store: 'Best Buy', market: 'US', currency: 'USD', amount: 69900, image: images + 'watch.webp', url: 'https://www.bestbuy.com/site/searchpage.jsp?st=Apple+Watch+Ultra+2', history: [799, 749, 699] },
].map(listing => ({ ...listing, provider: 'demo', lookup: { catalog: listing.identity }, basis: 'Sample price' }));

export function demoAmount(watch, checkNumber) {
  const step = watch.currency === 'JPY' ? 100 : 500;
  const pattern = [-2, -1, 1, 0, 2, -1];
  const base = demoListings.find(listing => listing.identity === watch.identity)?.amount ?? watch.amount;
  return Math.max(step, base + step * pattern[checkNumber % pattern.length]);
}
