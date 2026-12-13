import * as v from "valibot";
import type {
	ShadowbanPost,
	ShadowbanReport,
	ShadowbanVerdict,
} from "../api.ts";
import { type FetchError, fetchError } from "../fetch/errors.ts";
import { err, ok, type Result } from "../result.ts";

// 見たことのない値で全体を落とさないよう、値の種類は決め打ちせずに受ける
const flag = v.optional(v.nullable(v.boolean()), null);
const nullableString = v.optional(v.nullable(v.string()), null);

const UpstreamSchema = v.object({
	not_found: flag,
	suspend: flag,
	protect: flag,
	no_tweet: flag,
	search_ban: flag,
	search_suggestion_ban: flag,
	no_reply: flag,
	ghost_ban: flag,
	reply_deboosting: flag,
	api_status: v.optional(
		v.nullable(
			v.record(
				v.string(),
				v.nullable(
					v.object({ rate_limit: v.optional(v.nullable(v.boolean())) }),
				),
			),
		),
	),
	tweets: v.optional(
		v.nullable(
			v.array(
				v.object({
					url: v.string(),
					code: v.optional(v.nullable(v.number()), null),
					status: nullableString,
					isPinned: flag,
					type: nullableString,
				}),
			),
		),
	),
});

// 判定サイトの表示の対応表（status → 表示）と同じ分け方にする
const VERDICTS: Readonly<Record<string, ShadowbanVerdict>> = {
	AVAILABLE: "search_ok",
	FORBIDDEN: "search_excluded",
	QUATE_FORBIDDEN: "quote_source_excluded",
};

/** 判定サイトの check-by-user の応答を、chatsumi の形に直す */
export function toShadowbanReport(
	body: unknown,
): Result<ShadowbanReport, FetchError> {
	const parsed = v.safeParse(UpstreamSchema, body);
	if (!parsed.success) {
		return err(fetchError("site_changed", "unexpected checker response"));
	}
	const u = parsed.output;
	// 混んでいると判定が空のまま返るので、「BAN なし」と区別できるよう失敗にする
	if (Object.values(u.api_status ?? {}).some((s) => s?.rate_limit === true)) {
		return err(fetchError("rate_limited", "checker is rate limited"));
	}
	const account = {
		notFound: u.not_found,
		suspended: u.suspend,
		protected: u.protect,
		noTweet: u.no_tweet,
		searchSuggestionBan: u.search_suggestion_ban,
		searchBan: u.search_ban,
		ghostBan: u.ghost_ban,
		replyDeboosting: u.reply_deboosting,
		noReply: u.no_reply,
	};
	const postsExpected = !(
		account.notFound ||
		account.suspended ||
		account.protected ||
		account.noTweet
	);
	// 判定が取れなかった回も、空の配列で成功のように返ることがある
	if (postsExpected && (u.tweets ?? []).length === 0) {
		return err(fetchError("upstream_error", "checker returned no posts"));
	}
	const posts: ShadowbanPost[] = (u.tweets ?? []).map((t) => ({
		id: /\/status\/(\d+)/.exec(t.url)?.[1] ?? null,
		url: t.url,
		type: t.type,
		pinned: t.isPinned === true,
		verdict: (t.status && VERDICTS[t.status]) || "error",
		status: t.status,
		code: t.code,
	}));
	return ok({ account, posts });
}
