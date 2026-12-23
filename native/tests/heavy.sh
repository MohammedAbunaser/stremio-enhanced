#!/bin/bash
# Higher bitrate multi-track 10-bit HEVC with a six second keyframe interval.
set -eu
cd "$(dirname "$0")/../.dev/media"
if [[ ! -s multi.mkv ]]; then ../../tests/fixture.sh; fi
if ffmpeg -loglevel error -nostdin -f lavfi -i color=size=256x256 -frames:v 1 -c:v hevc_nvenc -pix_fmt p010le -f null -; then
  codec=(-c:v hevc_nvenc -profile:v main10 -pix_fmt p010le -preset p2 -rc cbr -vf scale=3840:2160:flags=fast_bilinear)
else
  codec=(-c:v libx265 -pix_fmt yuv420p10le -x265-params 'pools=4:log-level=error:scenecut=0' -preset ultrafast -vf scale=1920:1080)
fi
nice -n 10 ffmpeg -loglevel error -nostdin -y -i multi.mkv -map 0 "${codec[@]}" -b:v 32M -maxrate 34M -bufsize 64M -g 144 -c:a copy -c:s ass heavy.mkv
ffprobe -v error -show_entries stream=codec_name,width,height,pix_fmt -of csv=p=0 heavy.mkv
du -h heavy.mkv
