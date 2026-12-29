// Redraws web/public/share.png, the picture LinkedIn and other sites show for a link to the app.
// Usage, after `npm run build:preview`, with Playwright and its Chromium installed: node scripts/share_image.cjs
const { readFile } = require("node:fs/promises");
const { createServer } = require("node:http");
const { join } = require("node:path");
const { chromium } = require("playwright");

const root = join(__dirname, "..");
const TYPES = { html: "text/html", js: "text/javascript", css: "text/css", json: "application/json" };

// Keeps the app's title and the result panel, without the controls and the fine print.
const CSS = `
  body { overflow: hidden; }
  #root { display: flex; flex-direction: column; height: 100vh; }
  #root > :not(header, .result), header > :not(h1, h1 + p), .seabed { display: none !important; }
  header { flex: none; }
  .result { flex: 1; display: grid; }
  /* Lifts the dates clear of the waterline. */
  .result-main { transform: translateY(-26px); }
`;

(async () => {
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, "http://localhost").pathname;
    const file = path === "/" ? "/index.html" : path;
    try {
      const body = await readFile(join(root, "dist-preview", file));
      res.setHeader("Content-Type", TYPES[file.split(".").pop()] ?? "application/octet-stream");
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch();
  try {
    // 960 x 504 drawn at 1.25 gives 1200 x 630, with text large enough for a small preview.
    const page = await browser.newPage({ viewport: { width: 960, height: 504 }, deviceScaleFactor: 1.25, reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForSelector(".result-main b");
    await page.addStyleTag({ content: CSS });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(root, "web/public/share.png") });
  } finally {
    await browser.close();
    server.close();
  }
})();
