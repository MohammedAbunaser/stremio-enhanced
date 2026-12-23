// Copyright (C) 2017-2026 Smart code 203358507

import { useCallback, useMemo, useState } from 'react';

const useCarousel = (ids: string[], initiallyPaused: boolean) => {
    const [selection, setSelection] = useState({ activeId: ids[0], previousId: undefined as string | undefined });
    const [paused, setPaused] = useState(initiallyPaused);
    const index = Math.max(ids.indexOf(selection.activeId), 0);
    const currentId = ids[index];
    const nextId = ids[(index + 1) % ids.length];

    const shown = useMemo(() => new Set([currentId, selection.previousId, nextId]), [currentId, nextId, selection.previousId]);

    const go = useCallback((next: number) => {
        if (ids.length > 0) {
            const activeId = ids[((next % ids.length) + ids.length) % ids.length];
            setSelection((current) => current.activeId === activeId ? current : { activeId, previousId: current.activeId });
        }
    }, [ids]);

    const pause = useCallback(() => setPaused(true), []);
    const togglePaused = useCallback(() => setPaused((paused) => !paused), []);

    return { index, paused, shown, go, pause, togglePaused };
};

export default useCarousel;
