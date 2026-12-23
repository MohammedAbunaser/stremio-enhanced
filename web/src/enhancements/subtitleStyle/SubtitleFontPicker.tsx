import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_SETTINGS, getSetting, setSetting, subscribeSettings } from '../config';
import { importSubtitleFont, listSubtitleFonts, loadImportedSubtitleFont } from './subtitleFonts';
import styles from './SubtitleFontPicker.less';

const defaultFont = DEFAULT_SETTINGS.subtitleStyle.fontFamily;
const commonFonts = ['Noto Sans Arabic', 'Noto Naskh Arabic', 'DejaVu Sans', 'Liberation Sans', 'Arial', 'Segoe UI', 'Tahoma', 'Verdana', 'Georgia', 'Trebuchet MS', 'Arial Rounded MT Bold'];
const installedOptions = commonFonts.map((name) => ({ name, family: `"${name}", "Segoe UI", sans-serif` }));

function FontList({value,choose,options}:{value:string,choose:(v:string)=>void,options:{name:string,family:string}[]}) {
    const { t } = useTranslation();
    const ref=useRef<HTMLDialogElement>(null)
    const [query,filter]=useState('')
    return <span className={styles.select}>
        <button type="button" className={styles.trigger} onClick={()=>{
            filter('');
            ref.current?.showModal();
            requestAnimationFrame(() => {
                const dialog = ref.current;
                if (!dialog) return;
                const target = dialog.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
                    ?? dialog.querySelectorAll<HTMLButtonElement>('button')[1]
                    ?? dialog.querySelector<HTMLButtonElement>('button');
                target?.focus({ focusVisible: true } as FocusOptions);
                target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            });
        }}>
            {options.find(o=>o.family===value)?.name}
        </button>
        <dialog className={styles.fonts} ref={ref} onKeyDown={e=>e.stopPropagation()} onClick={e=>{
            e.stopPropagation()
            if(e.target===ref.current) ref.current.close()
        }}>
            <input placeholder={t('ENHANCED_SEARCH_FONTS', { defaultValue: 'Search fonts…' })} aria-label={t('ENHANCED_SEARCH_FONTS', { defaultValue: 'Search fonts' })} value={query} onChange={e=>filter(e.target.value)}/>
            <button type="button" onClick={()=>ref.current?.close()}>{t('CLOSE', { defaultValue: 'Close' })}</button>
            {options.filter(o=>o.name.toLowerCase().includes(query.trim().toLowerCase())).map(o=>
                <button type="button" key={o.family} aria-pressed={o.family===value}
                    onFocus={()=>void loadImportedSubtitleFont(o.family).catch(()=>{})}
                    onMouseEnter={()=>void loadImportedSubtitleFont(o.family).catch(()=>{})}
                    onClick={()=>{choose(o.family);ref.current?.close()}}>
                    {o.name}<br/><span style={{fontFamily:o.family}}>{t('ENHANCED_FONT_SAMPLE', { defaultValue: 'A new day · يوم جديد' })}</span>
                </button>)}
        </dialog>
    </span>
}

const SubtitleFontPicker = () => {
    const [style, setStyle] = useState(() => getSetting('subtitleStyle'));
    const [imported, setImported] = useState<{ family: string; name: string }[]>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const fileInput = useRef<HTMLInputElement>(null);

    useEffect(() => subscribeSettings(({ subtitleStyle }) => setStyle(subtitleStyle)), []);
    useEffect(() => {
        let active = true;
        const initial = getSetting('subtitleStyle');
        void listSubtitleFonts([initial.fontFamily, initial.arabicFontFamily ?? '']).then((fonts) => {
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
            setImported((fonts) => fonts.some((f) => f.family === family) ? fonts : [...fonts, { name, family }]);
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
                <FontList value={family} choose={v=>select(key,v)} options={[
                    {name:key==='fontFamily'?'Default':'Same as English',family:defaultValue},
                    ...(!hasSelectedOption?[{name:family.split(',')[0],family}]:[]),
                    ...installedOptions,...importedOptions
                ]}/>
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
