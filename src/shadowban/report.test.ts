import { describe, expect, it } from "vitest";
import { toShadowbanReport } from "./report.ts";

const clean = {
	not_found: false,
	suspend: false,
	protect: false,
	no_tweet: false,
	search_ban: false,
	search_suggestion_ban: false,
	no_reply: false,
	ghost_ban: false,
	reply_deboosting: false,
	api_status: {
		userSearchGroup: { rate_limit: false },
		userTimelineGroup: { rate_limit: false },
	},
};

const tweet = (id: string, status: string, extra: object = {}) => ({
	url: `https://x.com/example_user/status/${id}`,
	code: status === "AVAILABLE" ? 200 : 403,
	status,
	message: "ignored",
	tweetDate: "1970/01/01 00:00:00",
	isPinned: false,
	type: "POST",
	...extra,
});

describe("toShadowbanReport", () => {
	it("アカウントの判定と、ポストごとの判定を返す", () => {
		const res = toShadowbanReport({
			...clean,
			search_ban: true,
			user: { name: "ignored" },
			tweets: [
				tweet("9000000000000000001", "AVAILABLE", { isPinned: true }),
				tweet("9000000000000000002", "FORBIDDEN"),
				tweet("9000000000000000003", "QUATE_FORBIDDEN", { type: "QUOTE" }),
			],
		});
		expect(res).toEqual({
			ok: true,
			value: {
				account: {
					notFound: false,
					suspended: false,
					protected: false,
					noTweet: false,
					searchSuggestionBan: false,
					searchBan: true,
					ghostBan: false,
					replyDeboosting: false,
					noReply: false,
				},
				posts: [
					{
						id: "9000000000000000001",
						url: "https://x.com/example_user/status/9000000000000000001",
						type: "POST",
						pinned: true,
						verdict: "search_ok",
						status: "AVAILABLE",
						code: 200,
					},
					expect.objectContaining({
						id: "9000000000000000002",
						verdict: "search_excluded",
					}),
					expect.objectContaining({
						id: "9000000000000000003",
						type: "QUOTE",
						verdict: "quote_source_excluded",
					}),
				],
			},
		});
	});

	it.each(["NOT_FOUND", "UNKNOWN", "INVALID_URL", "SOMETHING_NEW"])(
		"status が %s ならエラーの判定にし、元の値も残す",
		(status) => {
			const res = toShadowbanReport({
				...clean,
				tweets: [tweet("1", status)],
			});
			expect(res.ok && res.value.posts[0]).toMatchObject({
				verdict: "error",
				status,
			});
		},
	);

	it("URL から ID が取れなければ null にする", () => {
		const res = toShadowbanReport({
			...clean,
			tweets: [{ ...tweet("1", "AVAILABLE"), url: "not a status url" }],
		});
		expect(res.ok && res.value.posts[0]?.id).toBeNull();
	});

	it("混んでいて取れなかったときは rate_limited", () => {
		const res = toShadowbanReport({
			...clean,
			api_status: { userTimelineGroup: { rate_limit: true } },
			tweets: [],
		});
		expect(res).toMatchObject({ ok: false, error: { type: "rate_limited" } });
	});

	it("ポストが返るはずなのに無ければ upstream_error", () => {
		const res = toShadowbanReport(clean);
		expect(res).toMatchObject({
			ok: false,
			error: { type: "upstream_error" },
		});
	});

	it("アカウントが見つからなければ、ポストが無くても成功にする", () => {
		const res = toShadowbanReport({ ...clean, not_found: true });
		expect(res).toMatchObject({
			ok: true,
			value: { account: { notFound: true }, posts: [] },
		});
	});

	it("ポストが返るはずなのに空なら upstream_error", () => {
		const res = toShadowbanReport({ ...clean, tweets: [] });
		expect(res).toMatchObject({
			ok: false,
			error: { type: "upstream_error" },
		});
	});

	it("値が無い項目は null にする", () => {
		const res = toShadowbanReport({ no_tweet: true, tweets: [] });
		expect(res.ok && res.value.account.ghostBan).toBeNull();
	});

	it("形が違えば site_changed", () => {
		for (const body of [null, "x", { tweets: [{ status: "AVAILABLE" }] }]) {
			expect(toShadowbanReport(body)).toMatchObject({
				ok: false,
				error: { type: "site_changed" },
			});
		}
	});
});
