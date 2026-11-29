const WORKSPACE_KEY = "discussion-whiteboard.meeting.stable-workspace.v1";
const uuid = (value: unknown): value is string => typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);

export type MeetingIdentityStore = Readonly<{ getOrCreate(createId: () => string): Promise<string> }>;

export const createMemoryMeetingIdentityStore = (): MeetingIdentityStore => {
  let current: string | null = null;
  return Object.freeze({ async getOrCreate(createId) {
    if (current !== null) return current;
    const created = createId();
    if (!uuid(created)) throw new Error("meeting-workspace-id-invalid");
    current = created;
    return current;
  } });
};

export class IndexedDbMeetingIdentityStore implements MeetingIdentityStore {
  constructor(private readonly factory: IDBFactory = indexedDB,
    private readonly databaseName = "discussion-whiteboard-meeting-identity-v1") {}

  async getOrCreate(createId: () => string): Promise<string> {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = this.factory.open(this.databaseName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("identity");
      request.onerror = () => reject(request.error ?? new Error("meeting-identity-open-failed"));
      request.onblocked = () => reject(new Error("meeting-identity-open-blocked"));
      request.onsuccess = () => resolve(request.result);
    });
    try {
      return await new Promise<string>((resolve, reject) => {
        const transaction = database.transaction("identity", "readwrite");
        const store = transaction.objectStore("identity");
        const request = store.get(WORKSPACE_KEY);
        let result: string | null = null;
        request.onerror = () => transaction.abort();
        request.onsuccess = () => {
          if (request.result !== undefined) {
            if (!uuid(request.result)) { transaction.abort(); return; }
            result = request.result; return;
          }
          const created = createId();
          if (!uuid(created)) { transaction.abort(); return; }
          result = created; store.add(created, WORKSPACE_KEY);
        };
        transaction.oncomplete = () => result ? resolve(result) : reject(new Error("meeting-identity-invalid"));
        transaction.onerror = () => reject(transaction.error ?? new Error("meeting-identity-write-failed"));
        transaction.onabort = () => reject(transaction.error ?? new Error("meeting-identity-invalid"));
      });
    } finally { database.close(); }
  }
}

export const getOrCreateStableWorkspaceId = (store: MeetingIdentityStore,
  createId: () => string = () => crypto.randomUUID()): Promise<string> => store.getOrCreate(createId);

export const createPageInstanceId = (createId: () => string = () => crypto.randomUUID()): string => {
  const value = createId();
  if (!uuid(value)) throw new Error("meeting-page-id-invalid");
  return value;
};
