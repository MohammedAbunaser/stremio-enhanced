import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SETTINGS_ROOT = path.resolve(import.meta.dirname, '../../src/routes/Settings');
const SEARCH_FILE = path.join(SETTINGS_ROOT, 'useSettingsSearch.ts');
const TOP_LEVEL_DIRS = [
    'Account',
    'Appearance',
    'Content',
    'Device',
    'Help',
    'Integrations',
    'Interface',
    'Player',
    'Streaming',
];

const collectTsxFiles = (dir: string): string[] => {
    if (!fs.existsSync(dir)) return [];
    const files: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            files.push(...collectTsxFiles(full));
        } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
            files.push(full);
        }
    }
    return files;
};

describe('routes/Settings/useSettingsSearch coverage', () => {
    it('indexes every static settings rowId across all top-level settings pages', () => {
        const searchSource = fs.readFileSync(SEARCH_FILE, 'utf8');
        const missing: string[] = [];

        for (const section of TOP_LEVEL_DIRS) {
            for (const file of collectTsxFiles(path.join(SETTINGS_ROOT, section))) {
                const src = fs.readFileSync(file, 'utf8');
                const matches = src.matchAll(/rowId=(?:\{'([^']+)'\}|"([^"]+)")/g);
                for (const m of matches) {
                    const rowId = m[1] || m[2];
                    if (!searchSource.includes(`'${rowId}'`) && !searchSource.includes(`"${rowId}"`)) {
                        missing.push(`${path.relative(SETTINGS_ROOT, file)} -> ${rowId}`);
                    }
                }
            }
        }

        assert.deepEqual(missing, [], `Unindexed settings rows in useSettingsSearch.ts:\n${missing.join('\n')}`);
    });
});
