import { describe, expect, it } from "vitest";
import { ApiError } from "../src/api/client";
import { endSession, forgetSession, makeQueryClient } from "../src/query-client";

describe("the session", () => {
  it("endSession drops every read and every write", async () => {
    const qc = makeQueryClient();
    await qc.fetchQuery({ queryKey: ["entries", "list"], queryFn: async () => ({ secret: 1 }) });
    await qc.getMutationCache().build(qc, { mutationFn: async () => "token" }).execute(undefined);
    expect(qc.getMutationCache().getAll()).toHaveLength(1);
    await endSession(qc);
    expect(qc.getMutationCache().getAll()).toHaveLength(0);
    expect(qc.getQueryData(["entries", "list"])).toBeUndefined();
  });

  it("forgetSession removes private reads but keeps the sign-in ones", async () => {
    const qc = makeQueryClient();
    await qc.fetchQuery({ queryKey: ["balance"], queryFn: async () => 1 });
    await qc.fetchQuery({ queryKey: ["auth-status", ""], queryFn: async () => 2 });
    forgetSession(qc);
    expect(qc.getQueryData(["balance"])).toBeUndefined();
    expect(qc.getQueryData(["auth-status", ""])).toBe(2);
  });

  it("looks at who you are again when any other read or write gets a 401", async () => {
    const qc = makeQueryClient();
    let reads = 0;
    qc.setQueryDefaults(["me"], { queryFn: async () => ++reads });
    await qc.fetchQuery({ queryKey: ["me"], queryFn: async () => ++reads });
    await qc.fetchQuery({ queryKey: ["balance"], queryFn: async () => { throw new ApiError(401, "unauthenticated", "Not signed in."); } }).catch(() => undefined);
    expect(qc.getQueryState(["me"])?.data).toBeUndefined(); // reset: nothing known about who you are
  });
});
