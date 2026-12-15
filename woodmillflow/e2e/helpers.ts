import { expect, type Browser, type Page } from '@playwright/test';

export const IPHONE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
};

export const LAPTOP = { viewport: { width: 1440, height: 900 } };

export async function newPhone(browser: Browser, width = 390) {
  const ctx = await browser.newContext({ ...IPHONE, viewport: { width, height: 844 }, locale: 'en-GB', timezoneId: 'Europe/London' });
  return ctx.newPage();
}

export async function newLaptop(browser: Browser) {
  const ctx = await browser.newContext({ ...LAPTOP, locale: 'en-GB', timezoneId: 'Europe/London' });
  return ctx.newPage();
}

/**
 * No sideways scrolling AND nothing cut off: every visible element must fit inside the screen,
 * unless it sits inside its own horizontally scrolling or clipping box (e.g. a wide table).
 */
export async function expectNoHorizontalOverflow(page: Page) {
  // Compare against the DEVICE width, not window.innerWidth: like iPhone Safari, mobile emulation widens
  // the page (and zooms out) when content is too wide, so innerWidth alone would hide the problem.
  const device = page.viewportSize()!.width;
  const result = await page.evaluate((inner) => {
    const clipped = (el: Element | null): boolean => {
      for (let e = el?.parentElement; e && e !== document.body; e = e.parentElement) {
        const ox = getComputedStyle(e).overflowX;
        if (ox === 'auto' || ox === 'scroll' || ox === 'hidden' || ox === 'clip') return true;
      }
      return false;
    };
    const offenders: string[] = [];
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.right <= inner + 1) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.position === 'fixed') continue;
      if (clipped(el)) continue;
      offenders.push(`${el.tagName.toLowerCase()}.${String((el as HTMLElement).className).slice(0, 50)} (right ${Math.round(r.right)}px)`);
    }
    return { scroll: document.documentElement.scrollWidth, layout: window.innerWidth, inner, offenders: offenders.slice(0, 3) };
  }, device);
  expect(result.layout, `page widened beyond the ${device}px screen on ${page.url()}`).toBeLessThanOrEqual(device);
  expect(result.scroll, `horizontal scrolling on ${page.url()}`).toBeLessThanOrEqual(result.inner);
  expect(result.offenders, `content cut off at the right on ${page.url()}`).toEqual([]);
}

export function ukToday() {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());
}

/** Fills one cutting item on the request form. */
export async function fillItem(
  page: Page,
  index: number,
  item: { category: string; description: string; thickness: string; length: string; width: string; quantity: string; extra?: string[] }
) {
  const card = page.getByTestId(`item-${index}`);
  await card.getByRole('radio', { name: item.category, exact: true }).click();
  await card.getByLabel('Material description').selectOption(item.description);
  await card.getByLabel('Thickness', { exact: true }).fill(item.thickness);
  await card.getByLabel('Length', { exact: true }).fill(item.length);
  await card.getByLabel('Width', { exact: true }).fill(item.width);
  await card.getByLabel('Quantity', { exact: true }).fill(item.quantity);
  for (const x of item.extra ?? []) await card.getByRole('checkbox', { name: x }).click();
}

/** Simulated sign-in through the same API the identity picker uses. Shares cookies with the page. */
export async function signInAs(page: Page, name: string) {
  const me = await (await page.request.get('/api/me')).json();
  const identity = (me.identities as { id: string; name: string }[]).find((i) => i.name === name);
  expect(identity, `demo identity ${name}`).toBeTruthy();
  const res = await page.request.post('/api/demo/identity', { data: { userId: identity!.id } });
  expect(res.ok()).toBeTruthy();
  return identity!.id;
}

/** Section A of the request form. */
export async function fillEmployee(
  page: Page,
  who: { clock: string; name: string; shed: string; department: string; line: string; hull?: string }
) {
  await page.getByLabel('Clock number').fill(who.clock);
  await page.getByLabel('Employee name').fill(who.name);
  await page.getByLabel('Shed', { exact: true }).selectOption({ label: who.shed });
  await page.getByLabel('Department', { exact: true }).selectOption({ label: who.department });
  await page.getByLabel('Production line').selectOption({ label: who.line });
  if (who.hull) await page.getByLabel('Boat / hull number').fill(who.hull);
}
