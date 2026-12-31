"""What the inspector draws for one song: its waveform, Serato's bar lines and its artwork. Reads only."""
import base64

import numpy as np

RATE = 150  # waveform points per second
BANDS = ((20, 200), (200, 2000), (2000, 16000))  # bass, mids, highs


def waveform(path):
    """{"seconds", "rate", "bands": [bass, mids, highs]}, each band one byte per point, base64."""
    import soundfile as sf
    from scipy.signal import stft
    y, sr = sf.read(path, dtype="float32", always_2d=True)
    seconds, y = len(y) / sr, y.mean(1)
    hop = round(sr / RATE)
    f, _, z = stft(y, sr, nperseg=1024, noverlap=1024 - hop, padded=False)
    power = np.abs(z) ** 2
    out = []
    for low, high in BANDS:
        level = np.sqrt(power[(f >= low) & (f < high)].sum(0))
        top = np.percentile(level, 99.5) or 1.0  # so one click doesn't flatten the rest
        out.append(base64.b64encode((np.clip(level / top, 0, 1) * 255).astype(np.uint8).tobytes()).decode())
    return {"seconds": round(seconds, 3), "rate": sr / hop, "bands": out}


def bars(path, seconds):
    """(start of every bar in ms, index of the first downbeat Serato marked), or ([], 0) without a beatgrid."""
    from .cues import bar_times, read_grid
    try:
        grid = read_grid(path)
        times, lead = bar_times(grid, seconds) if grid else ([], 0)
    except Exception:  # damaged grid or a very short song: draw no lines rather than wrong ones
        return [], 0
    return [int(round(t * 1000)) for t in times], lead


def artwork(path):
    """The cover as a data URL, or None."""
    from mutagen.id3 import ID3
    try:
        pictures = ID3(path).getall("APIC")
    except Exception:
        return None
    if not pictures:
        return None
    p = next((p for p in pictures if p.type == 3), pictures[0])
    mime = "image/png" if p.data[:4] == b"\x89PNG" else "image/jpeg" if p.data[:2] == b"\xff\xd8" else None
    return f"data:{mime};base64,{base64.b64encode(p.data).decode()}" if mime else None


def media(path):
    out = waveform(path)
    out["bars"], out["lead"] = bars(path, out["seconds"])
    out["art"] = artwork(path)
    return out
