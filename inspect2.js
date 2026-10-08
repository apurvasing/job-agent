const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.connectOverCDP(
    "http://" + "127.0.0.1:9222"
  );

  const context = browser.contexts()[0];
  const pages = context.pages();
  const page = pages[pages.length - 1];

  console.log("\n=== JOB AGENT FORM READER ===");
  console.log("PAGE:", await page.title());
  console.log("URL:", page.url());

  const dialogs = page.locator('[role="dialog"]');

let root = page.locator('.jobs-easy-apply-modal').first();

if (await root.count() === 0) {
  root = page.locator('[aria-labelledby*="jobs-apply"]').first();
}

if (await root.count() === 0) {
  const dialogs = page.locator('[role="dialog"]');

  for (let i = 0; i < await dialogs.count(); i++) {
    const d = dialogs.nth(i);
    const text = await d.innerText().catch(() => "");

    if (text.includes("Contact info") || text.includes("Submit application")) {
      root = d;
      break;
    }
  }
}

  console.log("\n--- VISIBLE APPLICATION ---");

  try {
    const text = await root.innerText();
    console.log(text.slice(0, 8000));
  } catch (e) {
    console.log("Could not read application text.");
  }

  console.log("\n--- EDITABLE FIELDS ---");

  const fields = root.locator(
    'input:not([type="hidden"]), textarea, select'
  );

  const count = await fields.count();

  for (let i = 0; i < count; i++) {
    const el = fields.nth(i);

    try {
      if (!(await el.isVisible())) continue;

      const info = await el.evaluate((e) => {
        let label = "";

        if (e.labels && e.labels.length) {
          label = e.labels[0].innerText.trim();
        }

        if (!label && e.getAttribute("aria-label")) {
          label = e.getAttribute("aria-label");
        }

        if (!label && e.getAttribute("placeholder")) {
          label = e.getAttribute("placeholder");
        }

        return {
          type: e.type || e.tagName.toLowerCase(),
          label: label,
          value: e.value || "",
          checked: e.checked || false
        };
      });

      console.log(info);
    } catch (e) {}
  }

  console.log("\n--- BUTTONS ---");

  const buttons = root.locator("button");
  const buttonCount = await buttons.count();

  for (let i = 0; i < buttonCount; i++) {
    const button = buttons.nth(i);

    try {
      if (await button.isVisible()) {
        const text = (await button.innerText()).trim();

        if (text) {
          console.log(text);
        }
      }
    } catch (e) {}
  }

  console.log("\n=== READ COMPLETE ===");

  process.exit();
})();