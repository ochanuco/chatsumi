import * as v from "valibot";
import type { FetchErrorType } from "./fetch/errors.ts";

export type FetchMode = "http" | "browser";

export type FetchTextInput = { url: string; mode?: FetchMode };

export type FetchTextSuccess = {
	ok: true;
	title: string | null;
	text: string;
	truncated: boolean;
	finalUrl: string;
	mode: FetchMode;
	status: number;
};

export type FetchTextFailure = {
	ok: false;
	error: { type: FetchErrorType; message: string; mode: FetchMode };
};

export type FetchTextResponse = FetchTextSuccess | FetchTextFailure;

export type FetchText = (input: FetchTextInput) => Promise<FetchTextResponse>;

function isHttpUrl(value: string): boolean {
	try {
		const { protocol } = new URL(value);
		return protocol === "http:" || protocol === "https:";
	} catch {
		return false;
	}
}

export const FetchTextInputSchema = v.object({
	url: v.pipe(
		v.string(),
		v.maxLength(2048),
		v.check(isHttpUrl, "url must be an http or https URL"),
	),
	mode: v.optional(v.picklist(["http", "browser"])),
});

/** 判定サイトが付ける判定。サイトの表示（検索OK・検索除外・引用元除外・エラー）に合わせる */
export type ShadowbanVerdict =
	| "search_ok"
	| "search_excluded"
	| "quote_source_excluded"
	| "error";

export type ShadowbanPost = {
	/** ツイート ID。2^53 を超えるので文字列で持つ。URL から取れなければ null */
	id: string | null;
	url: string;
	/** POST・REPOST・QUOTE など。判定サイトの値のまま */
	type: string | null;
	pinned: boolean;
	verdict: ShadowbanVerdict;
	/** 判定サイトの値のまま（AVAILABLE、FORBIDDEN など） */
	status: string | null;
	code: number | null;
};

/** アカウントの判定。判定サイトが値を返さなかった項目は null */
export type ShadowbanAccount = {
	notFound: boolean | null;
	suspended: boolean | null;
	protected: boolean | null;
	noTweet: boolean | null;
	searchSuggestionBan: boolean | null;
	searchBan: boolean | null;
	ghostBan: boolean | null;
	replyDeboosting: boolean | null;
	noReply: boolean | null;
};

export type ShadowbanReport = {
	account: ShadowbanAccount;
	posts: ShadowbanPost[];
};

export type CheckShadowbanInput = { screenName: string };

export type CheckShadowbanResponse =
	| ({ ok: true; screenName: string } & ShadowbanReport)
	| { ok: false; error: { type: FetchErrorType; message: string } };

export type CheckShadowban = (
	input: CheckShadowbanInput,
) => Promise<CheckShadowbanResponse>;

export const CheckShadowbanInputSchema = v.object({
	screenName: v.pipe(
		v.string(),
		v.trim(),
		v.transform((s) => s.replace(/^@/, "")),
		v.regex(
			/^[A-Za-z0-9_]{1,15}$/,
			"screenName must be 1-15 letters, digits or underscores",
		),
	),
});
