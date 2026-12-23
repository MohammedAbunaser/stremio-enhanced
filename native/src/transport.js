// Compatibility adapter for the same typed messages as the Windows shell.
(() => {
    if (location.origin !== 'http://localhost:8080' || window.top !== window) return;
    const events = new EventTarget();
    const post = data => window.webkit.messageHandlers.stremio.postMessage(data);
    const webview = Object.freeze({
        addEventListener: (type, listener) => events.addEventListener(type,listener),
        removeEventListener: (type, listener) => events.removeEventListener(type,listener),
        postMessage: post,
    });
    window.chrome ??= {};
    window.chrome.webview = webview;
    window.stremioLinux = Object.freeze({
        receive(batch) {
            for (const item of batch) {
                events.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(item)}));
            }
        },
        send(method, arg) {post(JSON.stringify({type:6,id:0,args:[method,arg]}));},
    });
})();
