// Copyright (C) 2017-2024 Smart code 203358507

import React from 'react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import Icon from '@stremio/stremio-icons/react';
import Button from 'stremio/components/Button';
import styles from './SideDrawerButton.less';

type Props = {
    className: string,
    onClick: () => void,
    isEpg: boolean,
};

const SideDrawerButton = ({ className, onClick, isEpg }: Props) => {
    const { t } = useTranslation();
    const label = isEpg ? t('LIVE_TV_SCHEDULE') : t('EPISODES', { defaultValue: 'Episodes' });
    return (
        <Button className={classNames(className, styles['side-drawer-button'])} role="button" title={label} aria-label={label} onClick={onClick}>
            <Icon name={'chevron-back'} className={styles['icon']} />
        </Button>
    );
};

export default SideDrawerButton;
