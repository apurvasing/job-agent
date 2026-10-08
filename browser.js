const { chromium } = require('playwright');

(async () => {
  const context = await chromium.launchPersistentContext(
    './browser-profile-chrome',
    {
      headless: false,
      channel: 'chrome',
      viewport: null
    }
  );

  const pages = context.pages();
  const page = pages[0] || await context.newPage();

  await page.goto('https://www.linkedin.com/');

  console.log('Job Agent running in Google Chrome.');
  console.log('Log in manually if required.');
  console.log('Press Control+C when finished.');

  await new Promise(() => {});
})();
