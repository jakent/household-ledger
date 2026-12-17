import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api } from "../src/api/client";

function stubFetch(status: number, body: unknown) {
  const fn = vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fn);
  return fn;
}
afterEach(() => vi.unstubAllGlobals());

describe("the API client", () => {
  it("lists Entries with the filters as a query string, leaving out what is unset", async () => {
    const fetch = stubFetch(200, { entries: [], nextCursor: null });
    await api.entries.list({ text: "milk", kind: "expense", hasOpenFlag: true, limit: 5 });
    expect(fetch).toHaveBeenCalledWith("/api/entries?text=milk&kind=expense&hasOpenFlag=true&limit=5", expect.objectContaining({ method: "GET" }));
  });

  it("writes JSON bodies with a JSON content type", async () => {
    const fetch = stubFetch(201, { id: "n1" });
    await api.notes.add("e1", "Looks right");
    expect(fetch).toHaveBeenCalledWith("/api/entries/e1/notes", expect.objectContaining({ method: "POST", body: '{"body":"Looks right"}', headers: { "content-type": "application/json" } }));
  });

  it("sends no body and no content type for an action without one", async () => {
    const fetch = stubFetch(200, { id: "e1" });
    await api.entries.confirm("e1");
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.body).toBeUndefined();
    expect(init.headers).toBeUndefined();
  });

  it("throws an ApiError carrying the code and details of a refusal", async () => {
    stubFetch(409, { code: "duplicate_ynab_transaction", message: "Held by another Entry.", details: { entry: { id: "e9" } } });
    const err = await api.entries.restore("e1").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, code: "duplicate_ynab_transaction", message: "Held by another Entry.", details: { entry: { id: "e9" } } });
  });
});
