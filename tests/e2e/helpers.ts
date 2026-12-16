// Shared by the UI tests. There is no command line (Phase 16): tests start tools by their
// code and give typed points through the editor of the test build.

import { expect, type Page } from '@playwright/test';

export async function submit(page: Page, ...lines: string[]): Promise<void> {
    for (const l of lines) await page.evaluate((t) => { window.__proper2d?.editor.submit(t); }, l);
}

// Texts of the message line, oldest first (without the lines submitted above).
export const messages = (page: Page, level?: string): Promise<string> => page.evaluate((lv) => (window.__proper2d?.editor.messages ?? [])
    .filter((m) => (lv === undefined ? m.level !== 'input' : m.level === lv)).map((m) => m.text).join('\n'), level);

export async function expectMessage(page: Page, text: string | RegExp, o: { timeout?: number } = {}): Promise<void> {
    const p = expect.poll(() => messages(page), o);
    if (typeof text === 'string') await p.toContain(text);
    else await p.toMatch(text);
}
