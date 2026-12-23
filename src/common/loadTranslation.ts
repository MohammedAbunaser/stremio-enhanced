import type { i18n as I18nInstance } from 'i18next';

const SUPPORTED_LOCALES = new Set([
    'ar-AR', 'be-BY', 'bg-BG', 'bn-BD', 'ca-ES', 'cs-CZ', 'da-DK', 'de-DE',
    'el-GR', 'en-US', 'eo-EO', 'es-ES', 'et-EE', 'eu-ES', 'fa-IR', 'fi-FI',
    'fr-FR', 'he-IL', 'hi-IN', 'hr-HR', 'hu-HU', 'id-ID', 'it-IT', 'ja-JP',
    'ko-KR', 'lt-LT', 'mk-MK', 'my-BM', 'nb-NO', 'ne-NP', 'nl-NL', 'nn-NO',
    'pa-IN', 'pl-PL', 'pt-BR', 'pt-PT', 'ro-RO', 'ru-RU', 'sk-SK', 'sl-SL',
    'sr-RS', 'sv-SE', 'ta-IN', 'te-IN', 'tr-TR', 'uk-UA', 'ur-PK', 'vi-VN',
    'zh-CN', 'zh-HK', 'zh-TW',
]);

const pendingLocales = new Map<string, Promise<void>>();

export const ensureLanguageLoaded = async (i18n: I18nInstance, language: string): Promise<void> => {
    if (!language || language === 'en-US' || !SUPPORTED_LOCALES.has(language)) {
        return;
    }
    if (i18n.hasResourceBundle(language, 'translation')) {
        return;
    }
    const existing = pendingLocales.get(language);
    if (existing) {
        return existing;
    }
    const load = import(
        /* webpackChunkName: "i18n-[request]" */
        /* webpackMode: "lazy" */
        `stremio-translations/${language}.json`
    )
        .then((mod: { default?: Record<string, string> } & Record<string, string>) => {
            const bundle = mod.default ?? mod;
            if (bundle && typeof bundle === 'object') {
                i18n.addResourceBundle(language, 'translation', bundle, true, true);
            }
        })
        .catch(() => undefined)
        .finally(() => {
            pendingLocales.delete(language);
        });
    pendingLocales.set(language, load);
    return load;
};

export const changeInterfaceLanguage = async (i18n: I18nInstance, language: string): Promise<void> => {
    await ensureLanguageLoaded(i18n, language);
    if (i18n.language !== language) {
        await i18n.changeLanguage(language);
    }
};
