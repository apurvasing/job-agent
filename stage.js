const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.connectOverCDP(
    "http://" + "127.0.0.1:9222"
  );

  const page = browser.contexts()[0].pages().slice(-1)[0];

  console.log("\n=== CURRENT EASY APPLY STAGE ===");

  const bodyText = await page.locator("body").innerText();

  const lines = bodyText
    .split("\n")
    .map(x => x.trim())
    .filter(Boolean);

  const keywords = [
    "Resume",
    "CV",
    "Upload",
    "Next",
    "Additional",
    "experience",
    "years",
    "salary",
    "notice",
    "current",
    "expected",
    "required"
  ];

  for (let i = 0; i < lines.length; i++) {
    if (
      keywords.some(k =>
        lines[i].toLowerCase().includes(k.toLowerCase())
      )
    ) {
      console.log(
        lines.slice(Math.max(0, i - 2), i + 4).join(" | ")
      );
    }
  }

  console.log("\n=== FILE INPUTS ===");

  const files = page.locator('input[type="file"]');
  console.log("FILE INPUT COUNT:", await files.count());

  console.log("\n=== END ===");

  process.exit();
})();