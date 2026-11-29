export type MeetingProfileIdentity = Readonly<{
  profileId: string;
  profileFingerprint: string;
  stableWorkspaceId: string;
  publicKeyJwk: JsonWebKey;
}>;

type StoredMeetingProfile = MeetingProfileIdentity & Readonly<{ privateKey: CryptoKey }>;

export type MeetingProfileStore = Readonly<{
  load(): Promise<StoredMeetingProfile | null>;
  save(profile: StoredMeetingProfile): Promise<void>;
}>;

export type MeetingProfileProvider = Readonly<{
  loadProfile(): Promise<MeetingProfileIdentity | null>;
  createProfileKey(): Promise<Readonly<{ publicKeyJwk: JsonWebKey }>>;
  persistProfile(identity: MeetingProfileIdentity): Promise<void>;
  sign(signingPayload: string): Promise<string>;
}>;

const id = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 256 &&
  value.trim() === value && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);

const publicJwk = (value: unknown): value is JsonWebKey => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Reflect.ownKeys(record).every((key) => typeof key === "string" && ["kty", "crv", "x", "y", "ext", "key_ops"].includes(key)) &&
    record.kty === "EC" && record.crv === "P-256" && record.ext === true && typeof record.x === "string" &&
    typeof record.y === "string" && Array.isArray(record.key_ops) && record.key_ops.length === 1 && record.key_ops[0] === "verify";
};

const validStoredProfile = (value: unknown): value is StoredMeetingProfile => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const key = record.privateKey as CryptoKey | undefined;
  const algorithm = key?.algorithm as EcKeyAlgorithm | undefined;
  return id(record.profileId) && id(record.profileFingerprint) && id(record.stableWorkspaceId) && publicJwk(record.publicKeyJwk) &&
    !!key && key.type === "private" && key.extractable === false && algorithm?.name === "ECDSA" && algorithm.namedCurve === "P-256" &&
    key.usages.length === 1 && key.usages[0] === "sign";
};

const base64Url = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
};

export const createMemoryMeetingProfileStore = (): MeetingProfileStore => {
  let value: StoredMeetingProfile | null = null;
  return Object.freeze({ load: async () => value, save: async (next) => {
    if (value && JSON.stringify(value.publicKeyJwk) !== JSON.stringify(next.publicKeyJwk)) {
      throw new Error("meeting-profile-conflict");
    }
    value = next;
  } });
};

export class IndexedDbMeetingProfileStore implements MeetingProfileStore {
  constructor(private readonly factory: IDBFactory = indexedDB,
    private readonly databaseName = "discussion-whiteboard-meeting-profile-v1") {}

  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = this.factory.open(this.databaseName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("profile");
      request.onerror = () => reject(request.error ?? new Error("meeting-profile-open-failed"));
      request.onblocked = () => reject(new Error("meeting-profile-open-blocked"));
      request.onsuccess = () => resolve(request.result);
    });
  }

  async load(): Promise<StoredMeetingProfile | null> {
    const database = await this.open();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = database.transaction("profile", "readonly");
        const request = transaction.objectStore("profile").get("current");
        request.onerror = () => reject(request.error ?? new Error("meeting-profile-read-failed"));
        request.onsuccess = () => resolve((request.result as StoredMeetingProfile | undefined) ?? null);
      });
    } finally { database.close(); }
  }

  async save(profile: StoredMeetingProfile): Promise<void> {
    const database = await this.open();
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction("profile", "readwrite");
        const store = transaction.objectStore("profile");
        const existing = store.get("current");
        existing.onerror = () => transaction.abort();
        existing.onsuccess = () => {
          const current = existing.result as StoredMeetingProfile | undefined;
          if (current && JSON.stringify(current.publicKeyJwk) !== JSON.stringify(profile.publicKeyJwk)) {
            transaction.abort(); return;
          }
          store.put(profile, "current");
        };
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error("meeting-profile-write-failed"));
        transaction.onabort = () => reject(transaction.error ?? new Error("meeting-profile-conflict"));
      });
    } finally { database.close(); }
  }
}

export const createMeetingProfileProvider = (options: Readonly<{
  store: MeetingProfileStore;
  crypto?: Crypto;
}>): MeetingProfileProvider => {
  const runtimeCrypto = options.crypto ?? globalThis.crypto;
  let current: StoredMeetingProfile | null | undefined;
  let pending: Readonly<{ privateKey: CryptoKey; publicKeyJwk: JsonWebKey }> | null = null;
  const load = async () => {
    if (current === undefined) current = await options.store.load();
    if (current !== null && !validStoredProfile(current)) throw new Error("meeting-profile-storage-invalid");
    return current;
  };
  return Object.freeze({
    async loadProfile() {
      const profile = await load();
      if (!profile) return null;
      const { privateKey: _privateKey, ...identity } = profile;
      return Object.freeze(identity);
    },
    async createProfileKey() {
      const existing = await load();
      if (existing) return Object.freeze({ publicKeyJwk: existing.publicKeyJwk });
      const pair = await runtimeCrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
      const publicKeyJwk = await runtimeCrypto.subtle.exportKey("jwk", pair.publicKey);
      if (!publicJwk(publicKeyJwk) || pair.privateKey.extractable) throw new Error("meeting-profile-key-invalid");
      pending = Object.freeze({ privateKey: pair.privateKey, publicKeyJwk: Object.freeze(publicKeyJwk) });
      return Object.freeze({ publicKeyJwk: pending.publicKeyJwk });
    },
    async persistProfile(identity) {
      const existing = await load();
      const key = pending ?? (existing ? { privateKey: existing.privateKey, publicKeyJwk: existing.publicKeyJwk } : null);
      if (!key || !id(identity.profileId) || !id(identity.profileFingerprint) || !id(identity.stableWorkspaceId) ||
          JSON.stringify(identity.publicKeyJwk) !== JSON.stringify(key.publicKeyJwk)) throw new Error("meeting-profile-persist-invalid");
      const stored = Object.freeze({ ...identity, publicKeyJwk: key.publicKeyJwk, privateKey: key.privateKey });
      try {
        await options.store.save(stored);
      } catch (error) {
        current = undefined;
        pending = null;
        throw error;
      }
      current = stored; pending = null;
    },
    async sign(signingPayload) {
      if (typeof signingPayload !== "string" || signingPayload.length === 0 || signingPayload.length > 8_192) {
        throw new Error("meeting-profile-payload-invalid");
      }
      const privateKey = pending?.privateKey ?? (await load())?.privateKey;
      if (!privateKey) throw new Error("meeting-profile-missing");
      const signature = new Uint8Array(await runtimeCrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey,
        new TextEncoder().encode(signingPayload)));
      if (signature.byteLength !== 64) throw new Error("meeting-profile-signature-invalid");
      return base64Url(signature);
    },
  });
};
