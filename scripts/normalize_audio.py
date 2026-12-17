"""음성 크기 맞추기: 파일마다 실제 크기(LUFS)를 재서 -16 LUFS(휴대폰 앱 보통 크기)로 올리고, 가장 큰 소리는 -1.5dB 아래로 눌러 찢어지지 않게.
사용: python scripts/normalize_audio.py audio/파일.mp3 ...   (tts.py가 새 음성을 만들 때도 자동으로 씀)
"""
import json, re, subprocess, sys, os

TARGET = -16.0


def measure(path):
    o = subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-i', path, '-af', 'ebur128=peak=true', '-f', 'null', '-'],
                       capture_output=True, text=True).stderr
    I = re.findall(r'I:\s+(-?[\d.]+) LUFS', o)
    return float(I[-1]) if I else None


def probe(path):
    o = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=sample_rate,channels,bit_rate',
                        '-of', 'json', path], capture_output=True, text=True).stdout
    s = (json.loads(o or '{}').get('streams') or [{}])[0]
    return int(s.get('sample_rate') or 24000), int(s.get('channels') or 1), int(s.get('bit_rate') or 64000)


def normalize(path, target=TARGET):
    I = measure(path)
    if I is None or I < -70:
        return None
    gain = target - I
    if abs(gain) < 0.7:
        return 0.0
    sr, ch, br = probe(path)
    tmp = path + '.tmp.mp3'
    r = subprocess.run(['ffmpeg', '-y', '-hide_banner', '-loglevel', 'error', '-i', path, '-af',
                        f'volume={gain:.2f}dB,alimiter=limit=0.84:attack=3:release=60:level=false',
                        '-ar', str(sr), '-ac', str(ch), '-c:a', 'libmp3lame', '-b:a', str(max(48, round(br / 1000))) + 'k', tmp])
    if r.returncode or not os.path.exists(tmp):
        return None
    os.replace(tmp, path)
    return gain


if __name__ == '__main__':
    for p in sys.argv[1:]:
        g = normalize(p)
        print(f'{p}\t{"건너뜀" if g is None else f"{g:+.1f}dB"}', flush=True)
