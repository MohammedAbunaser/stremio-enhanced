// Copyright (C) 2017-2026 Smart code 203358507

export type ParsedEpisodeTags = {
    cleanTitle: string;
    isFiller: boolean;
    isMixed: boolean;
    isRecap: boolean;
};

const EPISODE_TAG_RE = /\[\s*(filler|mixed(?:\s*(?:[-/]?\s*canon)?(?:\s*\/\s*filler)?)?|recap)\s*\]/gi;

export const parseEpisodeTags = (title?: string | null): ParsedEpisodeTags => {
    const raw = typeof title === 'string' ? title : '';
    if (!raw) {
        return {
            cleanTitle: '',
            isFiller: false,
            isMixed: false,
            isRecap: false,
        };
    }

    let isFiller = false;
    let isMixed = false;
    let isRecap = false;

    const stripped = raw.replace(EPISODE_TAG_RE, (_fullMatch, rawTag: string) => {
        const tag = rawTag.trim().toLowerCase();
        if (tag === 'filler') {
            isFiller = true;
        } else if (tag.startsWith('mixed')) {
            isMixed = true;
        } else if (tag === 'recap') {
            isRecap = true;
        }
        return ' ';
    });

    const cleanTitle = stripped.replace(/\s{2,}/g, ' ').trim();

    return {
        cleanTitle,
        isFiller,
        isMixed,
        isRecap,
    };
};
