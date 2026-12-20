
import { chromium } from 'playwright';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const username = process.env.BONK_USER;
const password = process.env.BONK_PASS;

const RUN_MINUTES = Number(process.env.RUN_FOR_MINUTES ?? 350);
const CLICK_INTERVAL = 17_000;

if (!username || !password) {
  throw new Error('Missing BONK_USER or BONK_PASS secrets.');
}

if (!Number.isFinite(RUN_MINUTES) || RUN_MINUTES <= 0) {
  throw new Error('Invalid RUN_FOR_MINUTES value.');
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

let browser;

async function main() {
  console.log('Launching Chromium...');

  browser = await chromium.launch({
    headless: true,
    args: [
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--disable-dev-shm-usage'
    ]
  });

  const context = await browser.newContext({
    viewport: { width: 1365, height: 768 }
  });
const page = await context.newPage();

page.setDefaultTimeout(45_000);
page.setDefaultNavigationTimeout(120_000);

// Browser diagnostics
page.on('pageerror', error => {
  console.error('[PAGE ERROR]', error.message);
});

page.on('console', message => {
  if (message.type() === 'error') {
    console.error('[CONSOLE ERROR]', message.text());
  }
});

page.on('requestfailed', request => {
  console.error(
    '[REQUEST FAILED]',
    request.url(),
    request.failure()?.errorText
  );
});

page.on('response', response => {
  if (response.status() >= 400) {
    console.error(
      '[HTTP ERROR]',
      response.status(),
      response.url()
    );
  }
});

  console.log('Opening Bonk.io...');
console.log('Navigating to Bonk.io...');

const response = await page.goto('https://bonk.io/', {
  waitUntil: 'domcontentloaded',
  timeout: 120_000
});
  
console.log('Waiting for Bonk.io game iframe...');

// Find the actual game frame.
const frameDeadline = Date.now() + 90_000;
let gameFrame = null;

while (Date.now() < frameDeadline) {
  gameFrame = page.frames().find(frame =>
    frame.url().includes('gameframe-release.html')
  );

  if (gameFrame) break;

  await delay(500);
}

if (!gameFrame) {
  console.error(
    'Available frames:',
    page.frames().map(frame => frame.url())
  );

  throw new Error('Bonk.io game iframe was not found.');
}

console.log('Game iframe found:', gameFrame.url());

// All game interactions must use this frame.
const game = gameFrame;

// Wait for the actual game interface.
await game.locator(
  '#guestOrAccountContainer_accountButton'
).waitFor({
  state: 'visible',
  timeout: 90_000
});

console.log('Bonk.io game interface loaded.');


console.log('HTTP status:', response?.status());
console.log('Final URL:', page.url());

// Allow the page to render before inspecting it.
await page.waitForTimeout(10_000);

const diagnostics = await page.evaluate(() => ({
  title: document.title,
  url: location.href,
  readyState: document.readyState,
  bodyText: document.body?.innerText?.slice(0, 3000),
  scripts: [...document.scripts]
    .map(script => script.src)
    .filter(Boolean),
  loginButtonExists:
    !!document.querySelector(
      '#guestOrAccountContainer_accountButton'
    )
}));

console.log(
  'PAGE DIAGNOSTICS:',
  JSON.stringify(diagnostics, null, 2)
);

// Save screenshot and HTML for inspection.
await page.screenshot({
  path: 'bonk-debug.png',
  fullPage: true
});

await writeFile(
  'bonk-debug.html',
  await page.content()
);

console.log('Browser diagnostics saved.');

  // LOGIN
  console.log('Waiting for login screen...');

  await game.locator('#guestOrAccountContainer_accountButton')
    .waitFor({ state: 'visible' });

  await game.locator('#guestOrAccountContainer_accountButton').click();

  await game.locator('#loginwindow_username').fill(username);
  await game.locator('#loginwindow_password').fill(password);

  await game.locator('#loginwindow_submitbutton').click();

  // Verify that login completed.
  await game.locator('#classic_mid_customgame').waitFor({
    state: 'visible',
    timeout: 90_000
  });

  console.log('Logged in.');

  // OPEN CUSTOM GAMES
  await game.locator('#classic_mid_customgame').click();

  await game.locator('#roomlistcreatebutton').click();

  // CREATE ROOM
  console.log('Creating room...');

  await game.locator('#roomlistcreatewindowgamename')
    .fill('making map');

  // Random room password, generated for this session.
  const roomPassword = randomBytes(8).toString('hex');

  await game.locator('#roomlistcreatewindowpassword')
    .fill(roomPassword);

  await game.locator('#roomlistcreatewindowmaxplayers').fill('1');

  // Set the actual checkbox.
  const unlisted = game.locator(
    '#roomlistcreatewindowunlistedcheckbox'
  );

  try {
    await unlisted.check({ force: true });
  } catch {
    // Fallback to the visual indicator if the input is hidden.
    if (!(await unlisted.isChecked())) {
      await unlisted.locator('xpath=..')
        .locator('.control_indicator')
        .click();
    }
  }

  if (!(await unlisted.isChecked())) {
    throw new Error('Could not enable the unlisted option.');
  }

  await game.locator('#roomlistcreatecreatebutton').click();

  // Wait for lobby creation.
  await page.waitForTimeout(10_000);

  await game.locator('#newbonklobby_mapbutton').waitFor({
    state: 'visible',
    timeout: 90_000
  });

  console.log('Room created.');


  // OPEN MAP MENU
  console.log('Opening map menu...');

  await game.locator('#newbonklobby_mapbutton').click();

  // OPEN CATEGORY DROPDOWN
  const dropdown = game.locator('#maploadtypedropdown');

  await dropdown.click();

  // Verify that the MY MAPS option is actually visible.
  const myMapsOption = game.locator(
    '#maploadtypedropdownoption7'
  );

  await myMapsOption.waitFor({
    state: 'visible',
    timeout: 20_000
  });

  const optionText = (await myMapsOption.innerText())
    .trim()
    .toUpperCase();

  console.log('Dropdown option found:', optionText);

  if (optionText !== 'MY MAPS') {
    throw new Error(
      `Wrong dropdown option! Expected MY MAPS, got: ${optionText}`
    );
  }

  // SELECT MY MAPS
  await myMapsOption.click();

  // Verify the selected category changed.
  await game.waitForFunction(() => {
    const title = document.querySelector(
      '#maploadtypedropdowntitle'
    );

    return title?.textContent.trim().toUpperCase() === 'MY MAPS';
  }, null, { timeout: 20_000 });

  console.log('Verified category: MY MAPS');

  await game.waitForTimeout(1500);

  // READ THE MAP LIST
  const maps = game.locator(
    '#maploadwindowmapscontainer .maploadwindowmapdiv'
  );

  await maps.first().waitFor({
    state: 'visible',
    timeout: 30_000
  });

  const mapEntries = await maps.evaluateAll(rows =>
    rows.map((row, index) => ({
      index,
      name: row.querySelector(
        '.maploadwindowtextname'
      )?.textContent.trim(),
      visibility: row.querySelector(
        '.maploadwindowtextpublished'
      )?.textContent.trim(),
      mode: row.querySelector(
        '.maploadwindowtextmode'
      )?.textContent.trim()
    }))
  );

  console.log(
    'MY MAPS CONTENTS:',
    JSON.stringify(mapEntries, null, 2)
  );

  // FIND THE EXPECTED MAP BY NAME.
  const expectedMapName = 'HELLO HOME PAGE';

  const selectedIndex = mapEntries.findIndex(
    entry => entry.name === expectedMapName
  );

  if (selectedIndex === -1) {
    throw new Error(
      `Could not find ${expectedMapName} in MY MAPS. ` +
      `Available maps: ${mapEntries.map(m => m.name).join(', ')}`
    );
  }

  console.log('Selecting:', expectedMapName);

  await maps.nth(selectedIndex).click();

  console.log('Expected map selected successfully.');

  // START GAME
  await game.locator('#newbonklobby_startbutton').click();

  console.log('Game started.');
  const replayButton = game.locator('#pretty_top_replay');

  await replayButton.waitFor({
    state: 'visible',
    timeout: 90_000
  });

  // REPEAT THE CLICK
  const stopAt = Date.now() + RUN_MINUTES * 60_000;

  let clicks = 0;

  console.log(`Starting ${RUN_MINUTES}-minute click loop.`);

  while (Date.now() < stopAt) {
    await delay(CLICK_INTERVAL);

    if (Date.now() >= stopAt) break;

await replayButton.evaluate(element => {
  element.click();
});
    clicks++;

    if (clicks % 10 === 0) {
      console.log(
        `Clicks: ${clicks} | ${new Date().toISOString()}`
      );
    }
  }

  console.log(`Worker finished. Total clicks: ${clicks}`);
}

try {
  await main();
} catch (error) {
  console.error('Automation failed:', error.message);
  process.exitCode = 1;
} finally {
  if (browser) {
    await browser.close().catch(() => {});
  }
}
