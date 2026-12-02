"""남자 목소리 비교 샘플: 같은 문장을 여러 남자 목소리로 읽어 diag/male/ 에 저장"""
import os, sys, subprocess, numpy as np
sys.path.insert(0, os.path.dirname(__file__))
import tts
OUT = os.path.join(os.path.dirname(__file__), '..', 'diag', 'male'); os.makedirs(OUT, exist_ok=True)
T = "I have stayed in this job because I can study during my breaks. One of the biggest advantages is that I can study a foreign language while working."
tts._load(); tts._voices = {k: tts._voices[k] for k in tts._voices.files}
V = tts._voices
V['mix_mf'] = 0.6 * V['am_michael'] + 0.4 * V['am_fenrir']
V['mix_mp'] = 0.5 * V['am_michael'] + 0.5 * V['am_puck']
cand = ['am_michael', 'am_fenrir', 'am_puck', 'am_echo', 'am_eric', 'am_liam', 'am_onyx', 'bm_george', 'bm_fable', 'mix_mf', 'mix_mp']
for v in cand:
    tts.save_mp3(tts.synth(T, v), os.path.join(OUT, f'{v}.mp3'), 64)
# 지금 목소리를 거르개 없이 원음 그대로(고음질) — 거르개 탓인지 목소리 탓인지 구분용
a = tts.synth(T, 'am_michael'); pcm = (np.clip(a, -1, 1) * 32767).astype(np.int16)
w = os.path.join(OUT, 'raw.wav'); import wave
with wave.open(w, 'wb') as f: f.setnchannels(1); f.setsampwidth(2); f.setframerate(24000); f.writeframes(pcm.tobytes())
subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', w, '-b:a', '128k', os.path.join(OUT, 'am_michael_raw.mp3')], check=True); os.remove(w)
print('ok', len(cand))
