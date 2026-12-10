import React, { useEffect, useRef, useState } from 'react';
import { DEFAULT_SETTINGS, getSetting, setSetting, subscribeSettings } from '../config';
import { importSubtitleFont, listSubtitleFonts, loadImportedSubtitleFont } from './subtitleFonts';
import styles from './SubtitleFontPicker.less';

const defaultFont = DEFAULT_SETTINGS.subtitleStyle.fontFamily;
const commonFonts = ['Arial', 'Segoe UI', 'Tahoma', 'Verdana', 'Georgia', 'Trebuchet MS', 'Arial Rounded MT Bold'];
const installedOptions = commonFonts.map((name) => ({ name, family: `"${name}", "Segoe UI", sans-serif` }));

const SubtitleFontPicker = () => {
    const [style, setStyle] = useState(() => getSetting('subtitleStyle'));
    const [imported, setImported] = useState<{ family: string; name: string }[]>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const fileInput = useRef<HTMLInputElement>(null);

    useEffect(() => subscribeSettings(({ subtitleStyle }) => setStyle(subtitleStyle)), []);
    useEffect(() => {
        let active = true;
        void listSubtitleFonts().then((fonts) => {
            if (active) setImported(fonts.map(({ family, name }) => ({ family, name })));
        }).catch(() => {});
        return () => { active = false; };
    }, []);
    useEffect(() => {
        void loadImportedSubtitleFont(style.fontFamily).catch(() => {});
        if (style.arabicFontFamily) void loadImportedSubtitleFont(style.arabicFontFamily).catch(() => {});
    }, [style.fontFamily, style.arabicFontFamily]);

    const select = (key: 'fontFamily' | 'arabicFontFamily', value: string) =>
        setSetting('subtitleStyle', { ...getSetting('subtitleStyle'), [key]: value });
    const importFont = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        setBusy(true);
        setError('');
        try {
            const { name, family } = await importSubtitleFont(file);
            setImported((fonts) => [...fonts, { name, family }]);
        } catch (err) {
            setError(err instanceof Error && err.message.startsWith('Choose a') ? err.message : 'The font could not be imported.');
        } finally {
            setBusy(false);
        }
    };
    const importedOptions = imported.map((font) => ({ name: font.name, family: `${font.family}, "Segoe UI", sans-serif` }));
    const renderSelect = (label: string, key: 'fontFamily' | 'arabicFontFamily') => {
        const family = style[key] ?? '';
        const defaultValue = key === 'fontFamily' ? defaultFont : '';
        const hasSelectedOption = family === defaultValue || [...installedOptions, ...importedOptions].some((font) => font.family === family);
        return (
            <label className={styles.field}>
                <span>{label}</span>
                <span className={styles.select}>
                    <select value={family} onChange={(event) => select(key, event.target.value)}>
                        <option value={defaultValue}>{key === 'fontFamily' ? 'Default' : 'Same as English'}</option>
                        {!hasSelectedOption && <option value={family}>{family.split(',')[0]}</option>}
                        <optgroup label="System fonts">
                            {installedOptions.map((font) => <option key={font.family} value={font.family}>{font.name}</option>)}
                        </optgroup>
                        {importedOptions.length > 0 && <optgroup label="Imported fonts">
                            {importedOptions.map((font) => <option key={font.family} value={font.family}>{font.name}</option>)}
                        </optgroup>}
                    </select>
                </span>
            </label>
        );
    };
    return (
        <div className={styles.picker}>
            {renderSelect('English', 'fontFamily')}
            {renderSelect('Arabic', 'arabicFontFamily')}
            <input hidden ref={fileInput} type="file" accept=".ttf,.otf,.woff,.woff2" onChange={importFont} />
            <button type="button" className={styles.import} disabled={busy} onClick={() => fileInput.current?.click()}>
                {busy ? 'Importing…' : 'Import font'}
            </button>
            {error && <small role="alert">{error}</small>}
        </div>
    );
};

export default SubtitleFontPicker;
