// Injected only in a fresh test profile on the headless compositor.
(() => {
    const settings = {holdSpaceSpeed: HOLD_RATE};
    localStorage.setItem('stremio_enhanced_settings_v1', JSON.stringify(settings));
    let n = 0;
    function trace(name, value) {
        const item = ['input', ++n, performance.now().toFixed(), name, value].join(' ');
        fetch('FIXTURE_URL/' + encodeURIComponent(item)).catch(() => {});
    }
    for (const key of ['keydown', 'keyup', 'keypress']) {
        window.addEventListener(key, e => trace(key, [e.code, e.keyCode, Number(e.repeat), e.target.tagName].join('/')), true);
    }
    window.preparePlayerKeys = () => {
        const control = document.querySelector('[class*="control-bar-button"][title]');
        control?.focus({preventScroll: true});
        if (control && document.activeElement === control) {
            fetch('FIXTURE_URL/control-focused');
        }
        if (BASE_RATE !== 1) window.stremioLinux.send('mpv-set-prop', ['speed', BASE_RATE]);
    };
    window.addEventListener('blur', () => trace('blur', 'window'));
    window.addEventListener('click', e => trace('click', e.target.tagName), true);
    window.chrome?.webview?.addEventListener('message', e => {
        const [kind, change] = JSON.parse(e.data).args || [];
        if (kind === 'mpv-prop-change' && ['pause', 'speed'].includes(change.name)) {
            trace(change.name, change.data);
            if (change.name === 'speed' && change.data === BASE_RATE) fetch('FIXTURE_URL/base-rate');
        }
    });
})();
