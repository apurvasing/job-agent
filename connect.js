const { chromium } = require('playwright');

(async () => {
  try {
    const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
    const context = browser.contexts()[0];

    let page = context.pages().find(
      p => p.url().includes('linkedin.com')
    );

    if (!page) {
      page = await context.newPage();
      await page.goto('https://www.linkedin.com/');
    }

    console.log('CONNECTED SUCCESSFULLY');
    console.log('Current page:', await page.title());
    console.log('URL:', page.url());

    await page.evaluate(() => {
      document.title = 'JOB AGENT CONNECTED - ' + document.title;
    });

    console.log('Automation control confirmed.');

  } catch (error) {
    console.error('Connection failed:', error.message);
  }
})();
