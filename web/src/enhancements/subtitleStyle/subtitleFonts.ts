type SavedFont = { family: string; name: string; bytes: ArrayBuffer };

const FONT_PREFIX = 'StremioImported-';
const FONT_STORE = 'fonts';
const loadedFonts = new Map<string, Promise<void>>();
let database: Promise<IDBDatabase> | undefined;

function openDatabase() {
    return database ??= new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('stremio-subtitle-fonts', 1);
        request.onupgradeneeded = () => request.result.createObjectStore(FONT_STORE, { keyPath: 'family' });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    }).catch((error) => {
        database = undefined;
        throw error;
    });
}

async function accessFonts<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
    const db = await openDatabase();
    return new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(FONT_STORE, mode);
        const request = operation(transaction.objectStore(FONT_STORE));
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = () => reject(transaction.error ?? request.error);
    });
}

const normalizeName = (name: string) => name.trim().toLowerCase();

const sameBytes = (a: ArrayBuffer, b: ArrayBuffer): boolean => {
    if (a.byteLength !== b.byteLength) return false;
    const viewA = new Uint8Array(a);
    const viewB = new Uint8Array(b);
    for (let i = 0; i < viewA.length; i++) {
        if (viewA[i] !== viewB[i]) return false;
    }
    return true;
};

const isDuplicateFont = (a: SavedFont, b: { name: string; bytes: ArrayBuffer }) =>
    sameBytes(a.bytes, b.bytes) || normalizeName(a.name) === normalizeName(b.name);

async function deleteFonts(families: string[]) {
    if (families.length === 0) return;
    const db = await openDatabase();
    return new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(FONT_STORE, 'readwrite');
        const store = transaction.objectStore(FONT_STORE);
        for (const family of families) {
            store.delete(family);
        }
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
    });
}

export async function listSubtitleFonts(preferredFamilies: string[] = []): Promise<SavedFont[]> {
    const all = await accessFonts<SavedFont[]>('readonly', (store) => store.getAll());
    const preferred = new Set(preferredFamilies.map((f) => f.split(',')[0].trim()).filter(Boolean));
    const ordered = [
        ...all.filter((f) => preferred.has(f.family)),
        ...all.filter((f) => !preferred.has(f.family)),
    ];
    const unique: SavedFont[] = [];
    const duplicateFamilies: string[] = [];

    for (const font of ordered) {
        if (unique.some((u) => isDuplicateFont(u, font))) {
            duplicateFamilies.push(font.family);
        } else {
            unique.push(font);
        }
    }

    if (duplicateFamilies.length > 0) {
        await deleteFonts(duplicateFamilies).catch(() => {});
    }

    return unique;
}

export function getImportedSubtitleFont(fontFamily: string) {
    const family = fontFamily.split(',')[0].trim();
    if (!family.startsWith(FONT_PREFIX)) return Promise.resolve<SavedFont | null>(null);
    return accessFonts<SavedFont | undefined>('readonly', (store) => store.get(family))
        .then((font) => font ?? null)
        .catch(() => null);
}

export function loadImportedSubtitleFont(fontFamily: string) {
    const family = fontFamily.split(',')[0].trim();
    if (!family.startsWith(FONT_PREFIX)) return Promise.resolve();
    const pending = loadedFonts.get(family);
    if (pending) return pending;
    const load = accessFonts<SavedFont | undefined>('readonly', (store) => store.get(family))
        .then(async (font) => {
            if (font) document.fonts.add(await new FontFace(family, font.bytes).load());
        }).catch((error) => {
            loadedFonts.delete(family);
            throw error;
        });
    loadedFonts.set(family, load);
    return load;
}

export async function importSubtitleFont(file: File) {
    if (!/\.(?:ttf|otf|woff2?)$/i.test(file.name) || file.size > 20 * 1024 * 1024) {
        throw new Error('Choose a TTF, OTF, WOFF or WOFF2 file under 20 MB.');
    }
    const name = file.name.replace(/\.[^.]+$/, '');
    const bytes = await file.arrayBuffer();
    const existing = (await listSubtitleFonts()).find((f) => isDuplicateFont(f, { name, bytes }));
    if (existing) {
        await loadImportedSubtitleFont(existing.family);
        return existing;
    }
    const font = {
        family: FONT_PREFIX + crypto.randomUUID(),
        name,
        bytes,
    };
    const face = await new FontFace(font.family, font.bytes).load();
    await accessFonts('readwrite', (store) => store.put(font));
    document.fonts.add(face);
    loadedFonts.set(font.family, Promise.resolve());
    return font;
}
