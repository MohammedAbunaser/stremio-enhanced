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

export function listSubtitleFonts() {
    return accessFonts<SavedFont[]>('readonly', (store) => store.getAll());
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
    const font = {
        family: FONT_PREFIX + crypto.randomUUID(),
        name: file.name.replace(/\.[^.]+$/, ''),
        bytes: await file.arrayBuffer(),
    };
    const face = await new FontFace(font.family, font.bytes).load();
    await accessFonts('readwrite', (store) => store.put(font));
    document.fonts.add(face);
    loadedFonts.set(font.family, Promise.resolve());
    return font;
}
