const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({
    headless: false
  });

  const page = await browser.newPage();

  await page.goto('https://www.google.com');

  console.log('Browser opened successfully.');
  console.log('Leave this Terminal window running.');

  await page.waitForTimeout(300000);

  await browser.close();
})();
