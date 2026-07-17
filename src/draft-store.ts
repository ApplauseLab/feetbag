const DATABASE_NAME = "feetbag-feedback";
const DATABASE_VERSION = 1;
const DRAFT_STORE = "drafts";
const ACTIVE_DRAFT_STORE = "activeDrafts";
const DRAFT_SCHEMA_VERSION = 1;

interface StoredDraft<T> {
  readonly schemaVersion: typeof DRAFT_SCHEMA_VERSION;
  readonly reviewSessionId: string | null;
  readonly revision?: number;
  readonly deleted?: boolean;
  readonly value?: T;
}

export class FeedbackDraftConflictError extends Error {
  constructor() {
    super("This feedback draft changed in another widget or tab.");
    this.name = "FeedbackDraftConflictError";
  }
}

export interface FeedbackDraftIdentity {
  readonly origin: string;
  readonly projectKey: string;
  readonly environment: string;
  readonly reviewSessionId: string | null;
}

export interface FeedbackDraftStore<T> {
  readonly reviewSessionId: string | null;
  readonly load: () => Promise<T | null>;
  readonly save: (value: T) => Promise<void>;
  readonly clear: () => Promise<void>;
}

const writeQueues = new Map<string, Promise<void>>();

export async function openFeedbackDraft<T>(identity: FeedbackDraftIdentity): Promise<FeedbackDraftStore<T>> {
  const database = await openDatabase();
  const namespace = JSON.stringify([identity.origin, identity.projectKey, identity.environment]);
  const explicitSessionId = normalizedSessionId(identity.reviewSessionId);
  const activeDraft = await getOrCreateActiveDraft(database, namespace, explicitSessionId);
  const draftKey = JSON.stringify([namespace, activeDraft.id]);
  let loadedRevision: number | null = null;

  const readDraft = async () => {
    const stored = await getValue<StoredDraft<T>>(database, DRAFT_STORE, draftKey);
    loadedRevision = storedRevision(stored);
    return stored?.schemaVersion === DRAFT_SCHEMA_VERSION && !stored.deleted ? stored.value ?? null : null;
  };

  const load = async () => {
    await pendingWrite(draftKey);
    return readDraft();
  };

  const mutate = (deleted: boolean, value?: T) => enqueueWrite(draftKey, async () => {
    if (loadedRevision === null) await readDraft();
    loadedRevision = await writeDraft(database, draftKey, loadedRevision!, {
      schemaVersion: DRAFT_SCHEMA_VERSION,
      reviewSessionId: activeDraft.reviewSessionId,
      deleted,
      value,
    });
  });

  return {
    reviewSessionId: activeDraft.reviewSessionId,
    load,
    save: (value) => mutate(false, value),
    clear: () => mutate(true),
  };
}

function normalizedSessionId(value: string | null) {
  const normalized = value?.trim();
  return normalized || null;
}

function createId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function enqueueWrite(key: string, operation: () => Promise<void>) {
  const previous = writeQueues.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(operation);
  writeQueues.set(key, next);
  void next.finally(() => {
    if (writeQueues.get(key) === next) writeQueues.delete(key);
  }).catch(() => undefined);
  return next;
}

function pendingWrite(key: string) {
  return writeQueues.get(key)?.catch(() => undefined) ?? Promise.resolve();
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("IndexedDB is unavailable."));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(DRAFT_STORE)) database.createObjectStore(DRAFT_STORE);
      if (!database.objectStoreNames.contains(ACTIVE_DRAFT_STORE)) database.createObjectStore(ACTIVE_DRAFT_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open feedback storage."));
    request.onblocked = () => reject(new Error("Feedback storage upgrade was blocked."));
  });
}

function getOrCreateActiveDraft(database: IDBDatabase, namespace: string, explicitSessionId: string | null): Promise<{ readonly id: string; readonly reviewSessionId: string | null }> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(ACTIVE_DRAFT_STORE, "readwrite");
    const store = transaction.objectStore(ACTIVE_DRAFT_STORE);
    const request = store.get(namespace);
    let active: { readonly id: string; readonly reviewSessionId: string | null } | null = null;

    request.onsuccess = () => {
      active = explicitSessionId
        ? { id: `session:${explicitSessionId}`, reviewSessionId: explicitSessionId }
        : (request.result as typeof active) ?? { id: `ad-hoc:${createId()}`, reviewSessionId: null };
      store.put(active, namespace);
    };
    transaction.oncomplete = () => active ? resolve(active) : reject(new Error("Could not open feedback storage."));
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not save feedback."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Feedback save was aborted."));
  });
}

function getValue<T>(database: IDBDatabase, storeName: string, key: IDBValidKey): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, "readonly");
    const request = transaction.objectStore(storeName).get(key);
    request.onsuccess = () => resolve((request.result as T | undefined) ?? null);
    request.onerror = () => reject(request.error ?? new Error("Could not read feedback storage."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Feedback storage read was aborted."));
  });
}

function storedRevision(stored: StoredDraft<unknown> | null) {
  return stored && Number.isSafeInteger(stored.revision) && stored.revision! >= 0 ? stored.revision! : 0;
}

function writeDraft<T>(database: IDBDatabase, key: IDBValidKey, expectedRevision: number, draft: StoredDraft<T>): Promise<number> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(DRAFT_STORE, "readwrite");
    const store = transaction.objectStore(DRAFT_STORE);
    const request = store.get(key);
    const nextRevision = expectedRevision + 1;
    let conflict: FeedbackDraftConflictError | null = null;

    request.onsuccess = () => {
      const current = (request.result as StoredDraft<T> | undefined) ?? null;
      if (storedRevision(current) !== expectedRevision) {
        conflict = new FeedbackDraftConflictError();
        transaction.abort();
        return;
      }
      store.put({ ...draft, revision: nextRevision }, key);
    };
    transaction.oncomplete = () => resolve(nextRevision);
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not save feedback."));
    transaction.onabort = () => reject(conflict ?? transaction.error ?? new Error("Feedback save was aborted."));
  });
}
