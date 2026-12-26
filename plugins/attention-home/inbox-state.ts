import { type PersonId, RequestInbox, type RequestInboxPage, type Static } from "@earendil-works/pi-roam/v1";
import { PageConnection, useAction, useHeld, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useState } from "react";

const INBOX_PAGE_SIZE = 10;

type InboxPage = Static<typeof RequestInboxPage>;

export type InboxState =
	| { readonly kind: "loading" }
	| { readonly kind: "unavailable" }
	| { readonly kind: "failed"; readonly retry: () => void }
	| { readonly kind: "ready"; readonly count: number; readonly page: InboxPage };

export function useAttentionInbox(person: PersonId | undefined): InboxState {
	const [retryTick, setRetryTick] = useState(0);
	const hold = useHeld(RequestInbox, person === undefined ? undefined : {}, ["revision"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const connection = useRegistry(PageConnection);
	const connected = connection === undefined || connection === "connected";
	const { overlap } = useAction(held);
	const generation = useMemo(
		() => ({ person, revision, connected, held, retryTick }),
		[person, revision, connected, held, retryTick],
	);
	const [result, setResult] = useState<{
		readonly generation: object;
		readonly value:
			| { readonly kind: "ready"; readonly count: number; readonly page: InboxPage }
			| { readonly kind: "failed" };
	}>();
	useEffect(() => {
		if (held === undefined || !connected) return;
		let active = true;
		queueMicrotask(() => {
			if (!active) return;
			void Promise.all([
				overlap((ctx) => held.plain.actionablePage({ limit: INBOX_PAGE_SIZE }, ctx)),
				overlap((ctx) => held.plain.count({}, ctx)),
			]).then(([pageReply, countReply]) => {
				if (!active) return;
				if (pageReply.kind !== "done" || countReply.kind !== "done") {
					setResult({ generation, value: { kind: "failed" } });
					return;
				}
				setResult({
					generation,
					value: { kind: "ready", count: countReply.value, page: pageReply.value },
				});
			});
		});
		return () => {
			active = false;
		};
	}, [held, connected, generation, overlap]);

	const retry = () => setRetryTick((n) => n + 1);
	if (person === undefined || hold.kind === "unavailable") return { kind: "unavailable" };
	if (hold.kind === "failed") return { kind: "failed", retry };
	if (hold.kind === "loading" || !connected) return { kind: "loading" };
	if (result?.generation !== generation) return { kind: "loading" };
	if (result.value.kind === "failed") return { kind: "failed", retry };
	return { kind: "ready", count: result.value.count, page: result.value.page };
}
