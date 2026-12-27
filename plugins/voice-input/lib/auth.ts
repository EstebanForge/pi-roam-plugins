// The page's sign-in as an HTTP request's Authorization header. Pi Roam keeps a person's sign-in token in localStorage
// (no cookie: SIGN_IN_STORAGE, "pi.sign-in"), and a route without a recognized principal answers 401; the page's fetches
// carry the token as a bearer.

import { SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";

export function authHeaders(): Readonly<Record<string, string>> {
	try {
		const token = typeof localStorage === "undefined" ? null : localStorage.getItem(SIGN_IN_STORAGE);
		return token === null || token === "" ? {} : { Authorization: `Bearer ${token}` };
	} catch {
		return {};
	}
}
