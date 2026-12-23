import React from 'react';
import { useTranslation } from 'react-i18next';
import { withCoreSuspender } from 'stremio/common';
import ModalDialog from 'stremio/components/ModalDialog';
import useDetails from '../Details/useDetails';
import styles from './SourcePicker.less';

const Streams = React.lazy(() => import(/* webpackChunkName: "source-picker-list" */ '../Details/Streams'));

type Props = {
    type: string,
    id: string,
    videoId: string,
    onClose: () => void,
    onSelectSource: (path: string) => void,
};

const LoadingSources = () => {
    const { t } = useTranslation();
    return (
        <div className={styles['loading']} role="status">
            {t('ENHANCED_LOADING_SOURCES', { defaultValue: 'Loading sources…' })}
        </div>
    );
};

const SourceList = withCoreSuspender(({ type, id, videoId, onSelectSource }: Props) => {
    const details = useDetails({ type, id, videoId });
    if (details.selected?.metaPath?.id !== id ||
        details.selected?.streamPath?.id !== videoId ||
        details.selected?.streamPath?.type !== type) {
        return <LoadingSources />;
    }
    return (
        <React.Suspense fallback={<LoadingSources />}>
            <Streams
                streams={details.streams}
                type={type}
                video={null}
                canMarkWatched={false}
                onSelectSource={onSelectSource}
            />
        </React.Suspense>
    );
}, LoadingSources);

const SourcePicker = (props: Props) => {
    const { t } = useTranslation();
    const title = t('ENHANCED_CHANGE_SOURCE', { defaultValue: 'Change source' });
    return (
        <ModalDialog
            title={title}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            autoFocus={true}
            onCloseRequest={props.onClose}
            onKeyDownCapture={(event: React.KeyboardEvent) => {
                if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    props.onClose();
                }
            }}
        >
            <div className={styles['sources']}>
                <SourceList {...props} />
            </div>
        </ModalDialog>
    );
};

export default SourcePicker;
