async function transfer(encoded,verify) {
    const result = value => window.webkit.messageHandlers.result.postMessage(JSON.stringify(value));
    try {
        if (location.origin !== 'http://localhost:8080') throw new Error();
        const decode = text => Uint8Array.from(atob(text), c=>c.charCodeAt(0));
        const {settings,fonts} = JSON.parse(new TextDecoder().decode(decode(encoded)));
        let matching=0, written=0, fontMatches=0;
        for (const [name, value] of Object.entries(settings)) {
            if (!verify && localStorage.getItem(name)===null && typeof value==='string') {
                localStorage.setItem(name,value);
                written++;
            }
            if (localStorage.getItem(name)===value) matching++;
        }
        if (fonts.length) {
            const db=await new Promise((resolve,reject)=>{
                const op=indexedDB.open('stremio-subtitle-fonts',1);
                op.onupgradeneeded=()=>op.result.createObjectStore('fonts',{keyPath:'family'});
                op.onsuccess=()=>resolve(op.result);
                op.onerror=reject;
            });
            await new Promise((resolve,reject)=>{
                const tx=db.transaction('fonts',verify?'readonly':'readwrite');
                tx.oncomplete=resolve;
                tx.onabort=reject;
                const store=tx.objectStore('fonts');
                for(const {name,family,bytes} of fonts){
                    const read=store.get(family);
                    read.onsuccess=()=>{
                        const source=decode(bytes);
                        if(!verify && !read.result){
                            store.add({name,family,bytes:source.buffer});
                            fontMatches++;
                        }else if(read.result){
                            const dest=new Uint8Array(read.result.bytes);
                            if(source.length===dest.length && source.every((x,i)=>x===dest[i]))fontMatches++;
                        }
                    };
                }
            });
            db.close();
        }
        const prefs=JSON.parse(localStorage.getItem('stremio_enhanced_settings_v1')||'{}');
        const integrations=Object.entries(prefs.integrations||{}).filter(([k,v])=>/(ApiKey|ClientId)$/.test(k)&&v).length;
        result({matching,written,fonts:fontMatches,integrations});
    }catch{result({error:true})}
}
