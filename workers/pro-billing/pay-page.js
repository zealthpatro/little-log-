/* The pay host's two pages, pay.little-cubby.com (Paddle plan PR1b): the product page at / and the page after
 * checkout at /done. Strings, not .html files, so the site's SEO tools and sitemap never see them and
 * .assetsignore keeps them off little-cubby.com; tools/pay_page_check.js holds them to the site's voice and
 * contrast rules instead.
 *
 * DRAFT WORDS. Every visible word below is a draft for the founder's decision sheet, row 1, and is not approved.
 * They follow DESIGN.md A1 (Personality) and A7 (Voice): warm, brief, second person, sentence case, no em-dashes.
 * They carry what Paddle's domain review asks for and nothing more: what Pro includes, the price, the 7-day trial
 * for new subscribers, links to the terms, privacy and refund pages, a contact address and a link to open Cubby.
 *
 * No script, no web font, no image and no host but little-cubby.com in a link. The one inline <style> is allowed
 * by its sha256 in the enforced strict policy (paddle-core cspHeaders), which the router computes from PAGE_CSS,
 * so an edit to the styles needs no other edit.
 */

/* The catalog the words quote. tools/pay_page_check.js holds it equal to the app's paywall and the pricing page. */
export const PRICES = Object.freeze({ currency: 'USD', monthly: 9, annual: 90 });
export const SITE = 'https://little-cubby.com';
export const CONTACT = 'support@little-cubby.com';

/* Colours from DESIGN.md A2 (light and dark), the accent from the marketing site's text-safe plum. */
export const PAGE_CSS = [
  ':root{color-scheme:light dark;--bg:#F4EEE3;--card:#FFFFFF;--ink:#2C2521;--soft:#6E635B;--line:#E7DECF;--accent:#96496C;--on-accent:#FFFFFF}',
  '@media (prefers-color-scheme:dark){:root{--bg:#1A1614;--card:#26201C;--ink:#F0E7DB;--soft:#B7A99A;--line:#3A312A;--accent:#E8B4CB;--on-accent:#1A1614}}',
  '*{box-sizing:border-box}',
  'html{-webkit-text-size-adjust:100%}',
  'body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}',
  'main{max-width:560px;margin:0 auto;padding:32px 16px 12px}',
  '.card{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:24px 20px}',
  'h1{margin:0 0 10px;font:600 32px/1.2 Georgia,"Times New Roman",serif}',
  'h2{margin:24px 0 8px;font-size:19px;line-height:1.3}',
  'p{margin:0 0 12px}',
  'ul{margin:0 0 12px;padding-left:20px}',
  'li{margin:0 0 8px}',
  'a{color:var(--accent);text-underline-offset:2px;overflow-wrap:anywhere}',
  'a:focus-visible{outline:3px solid var(--accent);outline-offset:3px;border-radius:6px}',
  '.lede{color:var(--soft)}',
  '.soon{display:inline-block;margin-left:0;padding:0 8px;border:1px solid var(--line);border-radius:999px;color:var(--accent);font-size:14px;font-weight:700;line-height:1.5;white-space:nowrap}',
  '.cta{display:inline-block;margin:8px 0 4px;padding:12px 22px;border-radius:999px;background:var(--accent);color:var(--on-accent);font-weight:700;text-decoration:none}',
  'footer{max-width:560px;margin:0 auto;padding:8px 16px 40px;color:var(--soft);font-size:15px}',
  'footer a{color:var(--soft)}',
].join('\n');

const LINK = Object.freeze({
  terms: SITE + '/terms/', privacy: SITE + '/privacy/', refund: SITE + '/refund/', app: SITE + '/app/', mail: 'mailto:' + CONTACT,
});

const shell = (title, body) => '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
  + '<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>' + title + '</title>\n'
  + '<style>' + PAGE_CSS + '</style>\n</head>\n<body>\n' + body + '\n</body>\n</html>\n';

/* Who runs Cubby (the founder's legal entity; the CEO approved the line, 18 Dec 2026): word for word, on both pages. */
const FOOTER = '<footer>\n<p>Cubby is run by RAS Inc.</p>\n<nav aria-label="Policies"><a href="' + LINK.terms + '">Terms</a> · <a href="' + LINK.privacy
  + '">Privacy</a> · <a href="' + LINK.refund + '">Refunds</a></nav>\n</footer>';

/* DRAFT (founder sheet row 1). */
export const PRODUCT_HTML = shell('Cubby Pro', [
  '<main>',
  '<div class="card">',
  '<h1>Cubby Pro</h1>',
  '<p class="lede">Logging and sharing with your family stay free, always. Pro adds a few extras.</p>',
  '<h2>What Pro includes</h2>',
  '<ul>',
  '<li>Hands-free voice logging: say what happened and Cubby writes it down</li>',
  '<li>Doctor visit reports: a clean PDF summary to bring to each appointment</li>',
  '<li>Shares without the "made with Cubby" mark</li>',
  '<li>Then &amp; Now keepsakes</li>',
  '<li>The full keepsake studio, with every template, font and palette</li>',
  '<li>Story and portrait formats, plus the whole sticker set</li>',
  '<li>Auto-enhance and background cutout, on your device</li>',
  /* Each extra not built yet carries its own label, so each comes off alone the day it ships (founder, 17 Dec 2026). */
  '<li>Adaptive routines <span class="soon">Coming soon</span></li>',
  '<li>Always-on reminders <span class="soon">Coming soon</span></li>',
  '<li>Insights <span class="soon">Coming soon</span></li>',
  '</ul>',
  '<h2>What it costs</h2>',
  '<p>$' + PRICES.monthly + ' a month, or $' + PRICES.annual + ' a year, in US dollars. At checkout you\'ll see your local currency if it\'s supported, or US dollars if not.</p>',
  '<p>In the UK, the EU, Australia and India, tax is included in your price. In the US and Canada, any sales tax where you live is added. Checkout shows it all before you pay.</p>',
  '<p>If you\'re new to Pro, you start with a 7-day free trial. Cancel before day 7 and you won\'t be charged.</p>',
  '<h2>Questions</h2>',
  '<p>Email <a href="' + LINK.mail + '">' + CONTACT + '</a> and we\'ll help.</p>',
  '<p><a class="cta" href="' + LINK.app + '">Open Cubby</a></p>',
  '</div>',
  '</main>',
  FOOTER,
].join('\n'));

/* DRAFT (founder sheet row 1). Paddle's checkout sends the browser here when it is done. */
export const DONE_HTML = shell('You\'re all set · Cubby Pro', [
  '<main>',
  '<div class="card">',
  '<h1>You\'re all set</h1>',
  '<p>Thank you for choosing Cubby Pro. It turns on for your family in Cubby shortly.</p>',
  '<p><a class="cta" href="' + LINK.app + '">Back to Cubby</a></p>',
  '<p>Questions? Email <a href="' + LINK.mail + '">' + CONTACT + '</a>.</p>',
  '</div>',
  '</main>',
  FOOTER,
].join('\n'));

/* Which words and styles this build serves: the first 16 hex digits of a sha256 over the styles and both pages.
   /health reports it, so pay(live) can tell a deployed page from the committed one. */
export async function pageId() {
  const bytes = new TextEncoder().encode(PAGE_CSS + '\n' + PRODUCT_HTML + '\n' + DONE_HTML);
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...d.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
