module.exports = function(source) {
 const patch = (from,to)=>{
   if(!source.includes(from)) throw Error('HTMLVideo changed: '+from)
   source=source.replaceAll(from,to)
 }
 patch("var videoElement = document.createElement('video');",`$&
    var audio, gain, limiter, eq;
    function setLevel(value, mode) {
        var level = Math.max(0, Math.min(200, Math.round(value)));
        if (!audio && (level>100 || mode) && (!videoElement.currentSrc || (new URL(videoElement.currentSrc).origin !== location.origin && !videoElement.crossOrigin))) { level=Math.min(level,100); mode=null; }
        videoElement.linuxVolume=level;
        if (!audio && (level > 100 || mode)) {
            audio = new AudioContext();
            gain = audio.createGain();
            limiter = audio.createDynamicsCompressor();
            eq = audio.createBiquadFilter();
            eq.type = 'peaking';
            eq.frequency.value = 2200;
            audio.createMediaElementSource(videoElement).connect(eq).connect(gain).connect(limiter).connect(audio.destination);
        }
        if (audio) {
            audio.resume();
            eq.gain.value = mode === 'Dialogue' ? 5 : 0;
            limiter.threshold.value = mode === 'Night' ? -28 : -2;
            limiter.knee.value = mode === 'Night' ? 18 : 2;
            limiter.ratio.value = mode === 'Night' ? 5 : 20;
            gain.gain.value = Math.max(1, level / 100);
        }
        videoElement.volume = Math.min(1, level / 100);
        onPropChanged('volume');
    }
    videoElement.linuxLevel = setLevel;`)
 patch('Math.floor(videoElement.volume * 100)', 'Math.round(videoElement.volume * 100 * (gain ? gain.gain.value : 1))')
 patch('videoElement.volume = Math.max(0, Math.min(100, parseInt(propValue, 10))) / 100;', "setLevel(propValue, window.linuxSound)")
 patch('videoElement.src = stream.url;',`if (/^https?:[/][/](127[.]0[.]0[.]1|localhost):1147[012][/]/.test(stream.url)) videoElement.crossOrigin='anonymous';
                            else videoElement.removeAttribute('crossorigin');
                            videoElement.src = stream.url;`)
 patch('destroyed = true;', 'destroyed = true; if(audio) audio.close();')
 return source
}
