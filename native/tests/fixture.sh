#!/usr/bin/env bash
# Six 30-second chapters with a distinct colour marker for the compositor test.
set -eu
cd "$(dirname "$0")/.."
mkdir -p .dev/media
cd .dev/media
printf '1\n00:00:01,000 --> 00:02:59,000\nNative subtitle test\n' > captions.srt
filters=""
i=0
for colour in red lime blue yellow magenta cyan; do
    filters+="drawbox=0:0:iw/2:ih:color=$colour:t=fill:enable='between(t,$i,$((i+30)))',"
    i=$((i+30))
done
ffmpeg -hide_banner -loglevel error -y -f lavfi -i "testsrc2=size=1280x720:rate=24:duration=180" \
    -f lavfi -i 'anullsrc=channel_layout=stereo:sample_rate=48000:duration=180' -i captions.srt \
    -map 0:v -map 1:a -map 1:a -map 2:s -vf "${filters%,}" -c:v libx264 -preset ultrafast -pix_fmt yuv420p \
    -threads 5 -g 72 -b:v 5000k -maxrate 6500k -bufsize 9M -c:a aac -c:s srt \
    -metadata:s:a:0 language=eng -metadata:s:a:1 language=jpn -metadata:s:s:0 language=eng multi.mkv
ffmpeg -hide_banner -loglevel error -y -i multi.mkv -map 0:v -map 0:a:0 -c copy -movflags +faststart single.mp4
