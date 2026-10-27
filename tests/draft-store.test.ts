import { describe, expect, it } from "bun:test";
import { FeedbackDraftConflictError, openFeedbackDraft } from "../src/draft-store";

const identity = {
  origin: "https://staging.example.test",
  projectKey: "concurrent-draft",
  environment: "staging",
  reviewSessionId: "review-1",
};

describe("openFeedbackDraft", () => {
  it("atomically shares one active ad-hoc draft across concurrent opens", async () => {
    const adHocIdentity = { ...identity, reviewSessionId: null };
    const transactionHarness = await trackActiveDraftTransactions();
    let first: Awaited<ReturnType<typeof openFeedbackDraft<{ note: string }>>>;
    let second: Awaited<ReturnType<typeof openFeedbackDraft<{ note: string }>>>;
    try {
      [first, second] = await Promise.all([
        openFeedbackDraft<{ note: string }>(adHocIdentity),
        openFeedbackDraft<{ note: string }>(adHocIdentity),
      ]);
    } finally {
      transactionHarness.restore();
    }

    expect(first.reviewSessionId).toBeNull();
    expect(second.reviewSessionId).toBeNull();
    expect(transactionHarness.modes).toEqual(["readwrite", "readwrite"]);
    expect(transactionHarness.maxPending).toBe(2);
    await first.save({ note: "shared draft" });
    expect(await second.load()).toEqual({ note: "shared draft" });

    const namespace = JSON.stringify([identity.origin, identity.projectKey, identity.environment]);
    const database = await openDatabase();
    const active = await getStoredValue<{ id: string; reviewSessionId: string | null }>(database, "activeDrafts", namespace);
    expect(active?.id.startsWith("ad-hoc:")).toBe(true);
    expect(active?.reviewSessionId).toBeNull();
    expect(await getStoredKeys(database, "drafts")).toEqual([JSON.stringify([namespace, active!.id])]);
  });

  it("keeps an explicit review session active when a later route has no session ID", async () => {
    const explicit = await openFeedbackDraft<{ note: string }>(identity);
    await explicit.save({ note: "session draft" });

    const continued = await openFeedbackDraft<{ note: string }>({ ...identity, reviewSessionId: null });
    expect(continued.reviewSessionId).toBe(identity.reviewSessionId);
    expect(await continued.load()).toEqual({ note: "session draft" });
  });

  it("rejects a stale save and leaves the latest revision available on reopen", async () => {
    const first = await openFeedbackDraft<{ note: string }>(identity);
    const stale = await openFeedbackDraft<{ note: string }>(identity);
    expect(await first.load()).toBeNull();
    expect(await stale.load()).toBeNull();

    await first.save({ note: "first writer" });
    await expect(stale.save({ note: "stale writer" })).rejects.toBeInstanceOf(FeedbackDraftConflictError);
    await expect(stale.clear()).rejects.toBeInstanceOf(FeedbackDraftConflictError);

    const reopened = await openFeedbackDraft<{ note: string }>(identity);
    expect(await reopened.load()).toEqual({ note: "first writer" });
  });

  it("keeps a revisioned clear from being resurrected by a stale store", async () => {
    const seed = await openFeedbackDraft<{ note: string }>(identity);
    await seed.load();
    await seed.save({ note: "clear me" });
    const clearer = await openFeedbackDraft<{ note: string }>(identity);
    const stale = await openFeedbackDraft<{ note: string }>(identity);
    expect(await clearer.load()).toEqual({ note: "clear me" });
    expect(await stale.load()).toEqual({ note: "clear me" });

    await clearer.clear();
    await expect(stale.save({ note: "resurrected" })).rejects.toBeInstanceOf(FeedbackDraftConflictError);

    const reopened = await openFeedbackDraft<{ note: string }>(identity);
    expect(await reopened.load()).toBeNull();
  });

  it("can establish its revision when saving before an explicit load", async () => {
    const store = await openFeedbackDraft<{ note: string }>(identity);
    await store.save({ note: "saved directly" });

    const reopened = await openFeedbackDraft<{ note: string }>(identity);
    expect(await reopened.load()).toEqual({ note: "saved directly" });
  });

  it("treats an unreleased record without a revision as revision zero", async () => {
    const namespace = JSON.stringify([identity.origin, identity.projectKey, identity.environment]);
    const key = JSON.stringify([namespace, `session:${identity.reviewSessionId}`]);
    const database = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction("drafts", "readwrite");
      transaction.objectStore("drafts").put({
        schemaVersion: 1,
        reviewSessionId: identity.reviewSessionId,
        value: { note: "legacy" },
      }, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });

    const store = await openFeedbackDraft<{ note: string }>(identity);
    expect(await store.load()).toEqual({ note: "legacy" });
    await store.save({ note: "revision one" });
    const reopened = await openFeedbackDraft<{ note: string }>(identity);
    expect(await reopened.load()).toEqual({ note: "revision one" });
  });

  it("trims explicit session IDs and treats whitespace-only IDs as ad-hoc", async () => {
    const trimmed = await openFeedbackDraft<{ note: string }>({ ...identity, reviewSessionId: "  review-1  " });
    expect(trimmed.reviewSessionId).toBe("review-1");
    await trimmed.save({ note: "trimmed" });
    const same = await openFeedbackDraft<{ note: string }>(identity);
    expect(await same.load()).toEqual({ note: "trimmed" });
    const blank = await openFeedbackDraft<{ note: string }>({ ...identity, projectKey: "blank-session", reviewSessionId: "  \t " });
    expect(blank.reviewSessionId).toBeNull();
  });

  it("isolates drafts by origin, project, and environment", async () => {
    const base = await openFeedbackDraft<{ note: string }>(identity);
    await base.save({ note: "private" });
    for (const alternate of [
      { ...identity, origin: "https://other.example.test" },
      { ...identity, projectKey: "other-project" },
      { ...identity, environment: "production" },
    ]) {
      const isolated = await openFeedbackDraft<{ note: string }>(alternate);
      expect(await isolated.load()).toBeNull();
    }
  });

  it("rejects opening when IndexedDB is unavailable", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
    try {
      Reflect.deleteProperty(globalThis, "indexedDB");
      await expect(openFeedbackDraft(identity)).rejects.toThrow("IndexedDB is unavailable.");
    } finally {
      if (descriptor) Object.defineProperty(globalThis, "indexedDB", descriptor);
    }
  });
});

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("feetbag-feedback", 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("drafts")) request.result.createObjectStore("drafts");
      if (!request.result.objectStoreNames.contains("activeDrafts")) request.result.createObjectStore("activeDrafts");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function getStoredValue<T>(database: IDBDatabase, storeName: string, key: IDBValidKey) {
  return new Promise<T | null>((resolve, reject) => {
    const transaction = database.transaction(storeName, "readonly");
    const request = transaction.objectStore(storeName).get(key);
    request.onsuccess = () => resolve((request.result as T | undefined) ?? null);
    request.onerror = () => reject(request.error);
  });
}

function getStoredKeys(database: IDBDatabase, storeName: string) {
  return new Promise<IDBValidKey[]>((resolve, reject) => {
    const transaction = database.transaction(storeName, "readonly");
    const request = transaction.objectStore(storeName).getAllKeys();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function trackActiveDraftTransactions() {
  const database = await openDatabase();
  const prototype = Object.getPrototypeOf(database) as { transaction: IDBDatabase["transaction"] };
  const originalTransaction = prototype.transaction;
  const modes: IDBTransactionMode[] = [];
  let pending = 0;
  let maxPending = 0;
  database.close();

  prototype.transaction = function (this: IDBDatabase, storeNames: string | string[], mode?: IDBTransactionMode, options?: IDBTransactionOptions) {
    const transaction = Reflect.apply(originalTransaction, this, [storeNames, mode, options]) as IDBTransaction;
    const names = typeof storeNames === "string" ? [storeNames] : storeNames;
    if (names.includes("activeDrafts")) {
      modes.push(mode ?? "readonly");
      pending += 1;
      maxPending = Math.max(maxPending, pending);
      const settled = () => { pending -= 1; };
      transaction.addEventListener("complete", settled, { once: true });
      transaction.addEventListener("abort", settled, { once: true });
    }
    return transaction;
  } as IDBDatabase["transaction"];

  return {
    modes,
    get maxPending() { return maxPending; },
    restore: () => { prototype.transaction = originalTransaction; },
  };
}
