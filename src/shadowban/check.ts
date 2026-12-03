import type { CheckShadowban } from "../api.ts";
import type { BrowserRunner } from "../fetch/browser.ts";
import { fetchError } from "../fetch/errors.ts";
import { err } from "../result.ts";
import { toShadowbanReport } from "./report.ts";

const CHECK_PATH = "/api/check-by-user";
// 判定サイトは直近 20 件も確かめるので、ページの表示と合わせて 5 秒ほどかかる（画面は「10 秒ほど」と案内している）
const TIMEOUT_MS = 45_000;

export type CheckShadowbanOptions = {
	run: BrowserRunner;
	siteUrl: string;
	timeoutMs?: number;
};

/**
 * 判定サイトの画面に ID を入れて送信し、画面が受け取った判定の応答を読む。
 * 判定の API はサイトのスクリプトが鍵を作って呼ぶもので、chatsumi からは直接呼ばない。
 */
export function createCheckShadowban(
	opts: CheckShadowbanOptions,
): CheckShadowban {
	const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS;
	return async ({ screenName }) => {
		const result = await opts.run({
			url: opts.siteUrl,
			timeoutMs,
			work: async (page, target, remainingMs) => {
				await page.goto(target.href, {
					waitUntil: "domcontentloaded",
					timeout: remainingMs(),
				});
				const input = page.locator('input:not([type="checkbox"])').first();
				await input.waitFor({ timeout: remainingMs() });
				// 外れていると直近 20 件の判定が返らない
				await page
					.locator("#searchban-check")
					.check({ timeout: remainingMs() });
				await input.fill(screenName, { timeout: remainingMs() });
				const [res] = await Promise.all([
					page.waitForResponse(
						(r) =>
							r.request().method() === "POST" &&
							new URL(r.url()).pathname === CHECK_PATH,
						{ timeout: remainingMs() },
					),
					input.press("Enter", { timeout: remainingMs() }),
				]);
				if (res.status() === 429) {
					return err(fetchError("rate_limited", "checker returned 429"));
				}
				if (!res.ok()) {
					return err(
						fetchError("upstream_error", `checker returned ${res.status()}`),
					);
				}
				let body: unknown;
				try {
					body = await res.json();
				} catch {
					return err(fetchError("upstream_error", "checker returned non-JSON"));
				}
				return toShadowbanReport(body);
			},
		});
		return result.ok
			? { ok: true, screenName, ...result.value }
			: { ok: false, error: result.error };
	};
}
