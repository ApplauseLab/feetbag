/** Counts connections opened through the global factory that are still open. The setup restores the factory after each test. */
export function trackConnections() {
  const factory = indexedDB;
  const connections = new Set<IDBDatabase>();
  let opened = 0;
  Object.assign(globalThis, {
    indexedDB: {
      open(name: string, version?: number) {
        const request = factory.open(name, version);
        request.addEventListener("success", () => {
          const database = request.result;
          const close = database.close.bind(database);
          opened += 1;
          connections.add(database);
          database.close = () => {
            connections.delete(database);
            close();
          };
        });
        return request;
      },
    },
  });
  return {
    factory,
    opened: () => opened,
    open: () => connections.size,
  };
}

/** Opens the draft database at the next schema version and reports whether an old connection blocked it. */
export function upgradeDraftDatabase(factory: IDBFactory = indexedDB) {
  return new Promise<"upgraded" | "blocked">((resolve, reject) => {
    const request = factory.open("feetbag-feedback", 2);
    request.onblocked = () => resolve("blocked");
    request.onsuccess = () => {
      request.result.close();
      resolve("upgraded");
    };
    request.onerror = () => reject(request.error);
  });
}
