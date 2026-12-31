const fs = require("node:fs");
const path = require("node:path");
const runtime = path.join(process.env.USERPROFILE, ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright");
const { chromium } = require(process.env.LANGYE_PLAYWRIGHT || runtime);

async function findVideos(topic) {
  const executablePath = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe"].find(fs.existsSync);
  const browser = await chromium.launch({ executablePath });
  try {
    const page = await browser.newPage({ locale: "zh-CN" });
    await page.goto("https://www.douyin.com/search/" + encodeURIComponent(topic) + "?type=video",
      { waitUntil: "domcontentloaded", timeout: 12000 });
    const cards = page.locator('a[href*="/video/"], a[href*="modal_id="]');
    await cards.first().waitFor({ state: "attached", timeout: 5500 });
    const filter = page.getByText("筛选", { exact: true }).first();
    if (await filter.isVisible()) {
      try {
        await filter.hover({ timeout: 1200 });
        const mostLiked = page.getByText("最多点赞", { exact: true }).first();
        if (!await mostLiked.isVisible()) await filter.click({ timeout: 1200 });
        if (await mostLiked.isVisible()) {
          const firstHref = await cards.first().getAttribute("href");
          await mostLiked.click({ timeout: 1500 });
          await page.waitForFunction(old => document.querySelector('a[href*="/video/"], a[href*="modal_id="]')?.getAttribute("href") !== old,
            firstHref, { timeout: 3000 }).catch(() => {});
        }
      } catch { /* The video cards remain usable when the sort menu is unavailable. */ }
    }
    const ids = new Set();
    for (let pageNumber = 0; pageNumber < 3; pageNumber++) {
      for (const href of await cards.evaluateAll(nodes => nodes.map(node => node.href))) {
        const url = new URL(href);
        if (url.hostname !== "www.douyin.com") continue;
        const id = url.pathname.match(/^\/video\/(\d+)\/?$/)?.[1] || url.searchParams.get("modal_id");
        if (/^\d{16,19}$/.test(id)) ids.add(id);
      }
      const before = await cards.count();
      if (!before || pageNumber === 2) break;
      await cards.last().scrollIntoViewIfNeeded({ timeout: 2000 });
      try { await cards.nth(before).waitFor({ state: "attached", timeout: 1500 }); }
      catch { break; }
    }
    return [...ids].slice(0, 48);
  } finally { await browser.close(); }
}
findVideos(process.argv[2]).then(ids => process.stdout.write(JSON.stringify(ids))).catch(() => process.stdout.write("[]"));
