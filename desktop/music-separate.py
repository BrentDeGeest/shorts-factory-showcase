"""Keeps the voices of a clip and leaves out the music (and other background sound).

Runs the MDX-Net vocal model (UVR-MDX-NET-Voc_FT, ONNX) on this PC with onnxruntime and numpy, both installed by
music-setup.py into the tool folder. Input and output: 44.1 kHz stereo 16-bit WAV.
Usage: music-separate.py <tool folder> <input.wav> <voice.wav>
Prints JSON progress lines: {"percent": n}.
"""
import json
import sys
import wave
from pathlib import Path

tool = Path(sys.argv[1]).resolve()
if tool.name != 'music-v1' or tool.parent.name != 'tools':
    raise RuntimeError('Invalid tool folder')
sys.path.insert(0, str(tool / 'site'))
import numpy as np  # noqa: E402
import onnxruntime as ort  # noqa: E402

N_FFT, HOP, DIM_F, DIM_T, COMPENSATE = 7680, 1024, 3072, 256, 1.021
CHUNK = HOP * (DIM_T - 1)
TRIM = N_FFT // 2
GEN = CHUNK - 2 * TRIM
BINS = N_FFT // 2 + 1
WINDOW = (0.5 - 0.5 * np.cos(2 * np.pi * np.arange(N_FFT) / N_FFT)).astype(np.float32)  # periodic Hann


def stft(x):
    """x: (2, CHUNK) -> (2, BINS, DIM_T) complex, centred like torch.stft(center=True)."""
    padded = np.pad(x, ((0, 0), (N_FFT // 2, N_FFT // 2)), mode='reflect')
    frames = np.lib.stride_tricks.sliding_window_view(padded, N_FFT, axis=1)[:, ::HOP][:, :DIM_T]
    return np.fft.rfft(frames * WINDOW, axis=2).transpose(0, 2, 1)


def istft(spec, length):
    """spec: (2, BINS, DIM_T) -> (2, length)."""
    frames = np.fft.irfft(spec.transpose(0, 2, 1), n=N_FFT, axis=2) * WINDOW
    total = N_FFT + HOP * (DIM_T - 1)
    out = np.zeros((2, total), dtype=np.float64)
    norm = np.zeros(total, dtype=np.float64)
    for t in range(DIM_T):
        out[:, t * HOP:t * HOP + N_FFT] += frames[:, t]
        norm[t * HOP:t * HOP + N_FFT] += WINDOW ** 2
    out /= np.where(norm > 1e-8, norm, 1)
    return out[:, N_FFT // 2:N_FFT // 2 + length]


def main():
    source, target = Path(sys.argv[2]), Path(sys.argv[3])
    with wave.open(str(source), 'rb') as w:
        if w.getnchannels() != 2 or w.getsampwidth() != 2 or w.getframerate() != 44100:
            raise RuntimeError('Expected 44.1 kHz stereo 16-bit audio')
        if w.getnframes() > 44100 * 600:
            raise RuntimeError('Audio longer than ten minutes')
        mix = np.frombuffer(w.readframes(w.getnframes()), dtype='<i2').reshape(-1, 2).T.astype(np.float32) / 32768
    session = ort.InferenceSession(str(tool / 'model.onnx'), providers=['CPUExecutionProvider'])
    samples = mix.shape[1]
    pad = GEN - samples % GEN
    padded = np.concatenate([np.zeros((2, TRIM), np.float32), mix, np.zeros((2, pad + TRIM), np.float32)], axis=1)
    parts = []
    steps = list(range(0, samples + pad, GEN))
    for n, start in enumerate(steps):
        spec = stft(padded[:, start:start + CHUNK])
        x = np.stack([spec.real, spec.imag], axis=1).reshape(1, 4, BINS, DIM_T)[:, :, :DIM_F].astype(np.float32)
        y = session.run(None, {'input': x})[0][0]
        full = np.zeros((4, BINS, DIM_T), np.float32)
        full[:, :DIM_F] = y
        full = full.reshape(2, 2, BINS, DIM_T)
        wave_out = istft(full[:, 0] + 1j * full[:, 1], CHUNK)
        parts.append(wave_out[:, TRIM:-TRIM])
        print(json.dumps({'percent': int((n + 1) * 100 / len(steps))}), flush=True)
    voice = np.concatenate(parts, axis=1)[:, :samples] * COMPENSATE
    data = (np.clip(voice, -1, 1) * 32767).astype('<i2').T.tobytes()
    with wave.open(str(target), 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(44100)
        w.writeframes(data)


main()
