import puppeteer from 'puppeteer-core';
import {existsSync} from 'node:fs';
import {loadContractSource} from './customer-contract-data';
import {renderContract} from './customer-contract-render';

let active = 0;
export async function createCustomerContractPdf(apiKey: string, accountId: string, contactId: string, bookingId: string): Promise<Uint8Array> {
  if (active >= 2) throw new Error('CONTRACT_BUSY');
  active++;
  try {
    const source = await loadContractSource(apiKey, accountId, contactId, bookingId);
    const html = renderContract(source);
    return await renderContractPdf(html);
  } finally { active--; }
}

export async function renderContractPdf(html: string): Promise<Uint8Array> {
  const binary = process.env['CHROME_EXECUTABLE_PATH'] || [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
  ].find(existsSync);
  if (!binary || !existsSync(binary)) throw new Error('CONTRACT_PDF_UNAVAILABLE');
  const headless = binary.endsWith('chrome-headless-shell') ? 'shell' : true;
  const browser = await puppeteer.launch({executablePath: binary, headless, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'], timeout: 20000});
  try {
    const page = await browser.newPage();
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on('request', request => { void (request.url().startsWith('data:') ? request.continue() : request.abort()); });
    await page.setContent(html, {waitUntil: 'load', timeout: 15000});
    return await page.pdf({format: 'A4', printBackground: true, preferCSSPageSize: true, timeout: 20000});
  } finally { await browser.close(); }
}
