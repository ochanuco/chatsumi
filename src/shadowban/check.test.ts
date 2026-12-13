import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBrowserRunner } from "../fetch/browser.ts";
import { fetchError } from "../fetch/errors.ts";
import { err, ok } from "../result.ts";
import { createCheckShadowban } from "./check.ts";

// CI には Chromium がないので、実行ファイルを渡したときだけ動かす
const executablePath = process.env.CHATSUMI_TEST_CHROME;

// 判定サイトに見立てたページ。チェックを外した状態で出し、送信の中身をそのまま判定に映す
const PAGE = `<!doctype html><meta charset="utf-8">
<input type="text" id="name">
<input type="checkbox" id="searchban-check">
<script>
document.getElementById("name").addEventListener("keydown", async (e) => {
	if (e.key !== "Enter") return;
	await fetch("/api/check-by-user", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			screen_name: e.target.value,
			searchban: document.getElementById("searchban-check")?.checked ?? true,
		}),
	});
});
</script>`;

describe.skipIf(!executablePath)("createCheckShadowban（実ブラウザ）", () => {
	let server: Server;
	let port: number;
	let status = 200;
	let page = PAGE;

	beforeAll(async () => {
		server = createServer((req, res) => {
			if (req.url === "/api/check-by-user" && req.method === "POST") {
				let raw = "";
				req.on("data", (chunk) => {
					raw += chunk;
				});
				req.on("end", () => {
					const sent = JSON.parse(raw) as {
						screen_name: string;
						searchban: boolean;
					};
					res.statusCode = status;
					if (status >= 500) {
						res.end("checker failed to read the timeline");
						return;
					}
					res.setHeader("content-type", "application/json");
					res.end(
						JSON.stringify({
							not_found: false,
							suspend: false,
							protect: false,
							no_tweet: false,
							search_ban: false,
							tweets: sent.searchban
								? [
										{
											url: `https://x.com/${sent.screen_name}/status/9000000000000000001`,
											code: 403,
											status: "FORBIDDEN",
											isPinned: false,
											type: "POST",
										},
									]
								: undefined,
						}),
					);
				});
				return;
			}
			res.setHeader("content-type", "text/html; charset=utf-8");
			res.end(page);
		});
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		port = (server.address() as AddressInfo).port;
	});

	afterAll(() => {
		server.close();
	});

	const check = (timeoutMs = 15_000) =>
		createCheckShadowban({
			siteUrl: `http://127.0.0.1:${port}/`,
			timeoutMs,
			run: createBrowserRunner({
				cdpUrl: "unused",
				maxConcurrency: 1,
				vet: async (url) =>
					url.hostname === "127.0.0.1"
						? ok(undefined)
						: err(fetchError("ssrf_blocked", "test")),
				isBlockedAddress: () => false,
				connect: () => chromium.launch({ executablePath, headless: true }),
			}),
		});

	it("ID を入れ、直近のポストの判定を付けて送り、応答を読む", async () => {
		status = 200;
		const res = await check()({ screenName: "example_user" });
		expect(res).toMatchObject({
			ok: true,
			screenName: "example_user",
			account: { searchBan: false },
			posts: [
				{
					id: "9000000000000000001",
					url: "https://x.com/example_user/status/9000000000000000001",
					verdict: "search_excluded",
				},
			],
		});
	});

	it("判定の API が 429 なら rate_limited", async () => {
		status = 429;
		const res = await check()({ screenName: "example_user" });
		expect(res).toMatchObject({ ok: false, error: { type: "rate_limited" } });
	});

	it("判定の API が 5xx なら、応答の本文を添えて upstream_error", async () => {
		status = 500;
		const res = await check()({ screenName: "example_user" });
		expect(res).toMatchObject({
			ok: false,
			error: {
				type: "upstream_error",
				message: "checker returned 500: checker failed to read the timeline",
			},
		});
	});

	it("チェックボックスが無い画面でも、そのまま送って応答を読む", async () => {
		status = 200;
		page = PAGE.replace('<input type="checkbox" id="searchban-check">', "");
		try {
			const res = await check()({ screenName: "example_user" });
			expect(res).toMatchObject({
				ok: true,
				posts: [{ verdict: "search_excluded" }],
			});
		} finally {
			page = PAGE;
		}
	});

	it("入力欄が無ければ site_changed", async () => {
		status = 200;
		page = PAGE.replace('<input type="text" id="name">', "");
		try {
			// 要素が現れるのを制限時間いっぱいまで待つので、短くする
			const res = await check(2_000)({ screenName: "example_user" });
			expect(res).toMatchObject({ ok: false, error: { type: "site_changed" } });
		} finally {
			page = PAGE;
		}
	});

	it("判定の API の path が変われば site_changed", async () => {
		status = 200;
		page = PAGE.replace('fetch("/api/check-by-user"', 'fetch("/api/renamed"');
		try {
			const res = await check(2_000)({ screenName: "example_user" });
			expect(res).toMatchObject({ ok: false, error: { type: "site_changed" } });
		} finally {
			page = PAGE;
		}
	});
});
