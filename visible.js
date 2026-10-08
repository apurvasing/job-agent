const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.connectOverCDP(
    "http://" + "127.0.0.1:9222"
  );

  const page = browser.contexts()[0].pages().slice(-1)[0];

  const fields = page.locator("input, select, textarea");

  console.log("\n=== VISIBLE FIELDS ===");

  for (let i = 0; i < await fields.count(); i++) {
    const el = fields.nth(i);

    try {
      if (!(await el.isVisible())) continue;

      const data = await el.evaluate(e => ({
        tag: e.tagName,
        type: e.type || "",
        label: e.labels?.[0]?.innerText?.trim() || "",
        aria: e.getAttribute("aria-label") || "",
        value: e.value || "",
        placeholder: e.placeholder || ""
      }));

      console.log(data);
    } catch {}
  }

  console.log("\n=== VISIBLE BUTTONS ===");

  const buttons = page.locator("button");

  for (let i = 0; i < await buttons.count(); i++) {
    const b = buttons.nth(i);

    try {
      if (!(await b.isVisible())) continue;

      const text = (await b.innerText()).trim();

      if (text) console.log(text);
    } catch {}
  }

  process.exit();
})();
