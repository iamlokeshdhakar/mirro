import { randomUUID } from "node:crypto";
import type { Database } from "@mirro/database";
import { describe, expect, it } from "vitest";
import { getBoardAccess, hashPassword, issueToken, readToken, verifyPassword } from "./index.ts";

const secret = "s".repeat(40);
const user = { id: "u1", name: "Ana" };

describe("tokens", () => {
  it("round-trips, for the right use only", async () => {
    const token = await issueToken(secret, user, "realtime", 60);
    expect(await readToken(secret, token, ["realtime"])).toEqual(user);
    expect(await readToken(secret, token, ["api"])).toBeNull();
  });
  it("rejects expired, foreign and altered tokens", async () => {
    const token = await issueToken(secret, user, "api", 60);
    expect(await readToken("x".repeat(40), token, ["api"])).toBeNull();
    expect(await readToken(secret, await issueToken(secret, user, "api", -10), ["api"])).toBeNull();
    const [header, , signature] = token.split(".");
    const forged = Buffer.from(
      JSON.stringify({ sub: "u2", name: "Eve", aud: "api", iss: "mirro" }),
    );
    expect(
      await readToken(secret, `${header}.${forged.toString("base64url")}.${signature}`, ["api"]),
    ).toBeNull();
    const none = Buffer.from('{"alg":"none"}').toString("base64url");
    expect(await readToken(secret, `${none}.${forged.toString("base64url")}.`, ["api"])).toBeNull();
  });
});

describe("passwords", () => {
  it("verifies the right password only, and never stores it", async () => {
    const stored = await hashPassword("correct horse");
    expect(stored).not.toContain("correct");
    expect(await verifyPassword("correct horse", stored)).toBe(true);
    expect(await verifyPassword("wrong horse", stored)).toBe(false);
    expect(await verifyPassword("anything", null)).toBe(false);
  });
});

describe("getBoardAccess", () => {
  it("asks once for the same question at the same moment, and again afterwards", async () => {
    let trips = 0;
    const db = {
      $queryRaw: async () => {
        trips++;
        return [{ role: "editor", archived: false }];
      },
    } as unknown as Database;
    const [ana, ben, board] = [randomUUID(), randomUUID(), randomUUID()];
    const burst = Array.from({ length: 100 }, (_, i) =>
      getBoardAccess(db, i % 2 ? ana : ben, board),
    );
    expect(new Set((await Promise.all(burst)).map((a) => a.status))).toEqual(new Set(["ok"]));
    expect(trips).toBe(2); // one for each person
    await getBoardAccess(db, ana, board); // a role may have changed since
    expect(trips).toBe(3);
  });
});
