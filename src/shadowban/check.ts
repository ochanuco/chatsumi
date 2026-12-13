import type { Response } from "playwright-core";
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
			// どの段階で失敗したかで type を分ける。判定サイトが落ちているか（network_error）、
			// X から取れなかったか（upstream_error、rate_limited）は待てば直るが、画面や応答が変わった（site_changed）ものは直らない
			work: async (page, target, remainingMs) => {
				try {
					const doc = await page.goto(target.href, {
						waitUntil: "domcontentloaded",
						timeout: remainingMs(),
					});
					if (doc && !doc.ok()) {
						return err(
							fetchError(
								"network_error",
								`checker page returned ${doc.status()}`,
							),
						);
					}
				} catch {
					return err(fetchError("network_error", "checker page unreachable"));
				}

				const input = page.locator('input:not([type="checkbox"])').first();
				try {
					await input.waitFor({ timeout: remainingMs() });
					// 判定サイトがこのチェックボックスを出していた間は、外れていると直近 20 件の判定が返らなかった。
					// 今の画面には無く、何もしなくても直近のポストが返る
					const searchban = page.locator("#searchban-check");
					if ((await searchban.count()) > 0) {
						await searchban.check({ timeout: remainingMs() });
					}
					await input.fill(screenName, { timeout: remainingMs() });
				} catch {
					return err(fetchError("site_changed", "checker form not found"));
				}

				let res: Response;
				try {
					[res] = await Promise.all([
						page.waitForResponse(
							(r) =>
								r.request().method() === "POST" &&
								new URL(r.url()).pathname === CHECK_PATH,
							{ timeout: remainingMs() },
						),
						input.press("Enter", { timeout: remainingMs() }),
					]);
				} catch {
					return err(
						fetchError("site_changed", "checker did not call the check API"),
					);
				}
				if (res.status() === 429) {
					return err(fetchError("rate_limited", "checker returned 429"));
				}
				if (!res.ok()) {
					const detail = (await res.text().catch(() => ""))
						.replace(/\s+/g, " ")
						.trim()
						.slice(0, 200);
					return err(
						fetchError(
							"upstream_error",
							`checker returned ${res.status()}${detail ? `: ${detail}` : ""}`,
						),
					);
				}
				let body: unknown;
				try {
					body = await res.json();
				} catch {
					return err(fetchError("site_changed", "checker returned non-JSON"));
				}
				return toShadowbanReport(body);
			},
		});
		return result.ok
			? { ok: true, screenName, ...result.value }
			: { ok: false, error: result.error };
	};
}
