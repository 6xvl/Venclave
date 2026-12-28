"""Makes the installer's nine sounds from nothing, so there is no licence to follow: python scripts/sounds.py assets/sounds"""
import argparse
from pathlib import Path
import wave

import numpy as np

RATE = 44100


def smooth(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def clay(start, end, ms, attack, decay, flex, pan=0):
    """A yielding diaphragm: pitch bends once and the pressure color recedes."""
    count = round(ms * RATE / 1000)
    t = np.arange(count) * 1000 / RATE
    u = smooth(t / flex)
    phase = 2 * np.pi * np.cumsum(start * (end / start) ** u) / RATE
    pressure = np.exp(-t / (decay * 0.34))
    stroke = np.sin(phase) * (1 - 0.14 * pressure * np.sin(phase) ** 2)
    envelope = smooth(t / attack) * np.exp(-(t / decay) ** 1.35)
    envelope *= smooth((t[-1] - t) / min(32, ms / 3))
    return (stroke * envelope)[:, None] * np.array([1 - pan, 1 + pan])


def breath(hz, decay, rise):
    """For the entrance: one pure tone that comes up like breath on glass, its octave a little later, in a small dark room."""
    t = np.arange(round(decay * 6 * RATE)) / RATE
    up = lambda s: np.sin(np.minimum(t / s, 1) * np.pi / 2) ** 2
    tone = np.sin(2 * np.pi * hz * t) * np.exp(-t / decay) * up(rise) + 0.13 * np.sin(4 * np.pi * hz * t) * np.exp(-t / (decay * 0.7)) * up(rise * 2)
    far = t[:round(0.3 * RATE)]
    walls = np.random.default_rng(11).standard_normal((len(far), 2)) * np.exp(-far / 0.045)[:, None]
    size = len(t) + len(far)
    f = np.fft.rfftfreq(size, 1 / RATE)[:, None]
    walls = np.fft.rfft(walls, size, axis=0) * (f / np.hypot(f, 220)) ** 2 / np.sqrt(1 + (f / 2200) ** 4)
    walls /= np.sqrt((np.fft.irfft(walls, size, axis=0) ** 2).sum(0))
    sound = tone[:, None] + 0.17 * np.fft.irfft(np.fft.rfft(tone, size)[:, None] * walls, size, axis=0)[:len(t)]
    return sound[:round(2.3 * RATE)] * smooth((2.3 - t[:round(2.3 * RATE)]) / 0.4)[:, None]


def layer(*parts):
    size = max(offset + len(sound) for offset, sound in parts)
    result = np.zeros((size, 2))
    for offset, sound in parts:
        result[offset:offset + len(sound)] += sound
    return result


def palette():
    return {   # how loud at most, in dB, and the sound
        'open': (-18.5, breath(329.6, 0.42, 0.15)),
        'press': (-25, clay(520, 458, 75, 6, 19, 13)),
        'dark': (-25, clay(570, 395, 144, 12, 40, 68)),
        'light': (-25, clay(395, 570, 144, 12, 40, 68)),
        'ask': (-20, clay(432, 495, 255, 16, 81, 119)),
        'done': (-10, layer(
            (0, clay(436, 500, 560, 23, 198, 70, -0.08)),
            (round(0.078 * RATE), 0.65 * clay(750, 750, 482, 47, 155, 1, 0.17)),
            (round(0.126 * RATE), 0.29 * clay(1000, 1000, 434, 73, 127, 1, -0.18)),
        )),
        'failed': (-19, clay(468, 361, 335, 19, 105, 125)),
        'bye': (-20, clay(550, 369, 420, 15, 137, 255)),
        'poke': (-27, clay(470, 638, 96, 8, 26, 23)),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    folder = parser.parse_args().folder
    folder.mkdir(parents=True, exist_ok=True)
    for name, (db, sound) in palette().items():
        gain = 10 ** (db / 20) / np.max(np.abs(sound))
        pcm = np.rint(sound * (32767 * gain)).astype('<i2')
        with wave.open(str(folder / f'{name}.wav'), 'wb') as output:
            output.setparams((2, 2, RATE, 0, 'NONE', 'not compressed'))
            output.writeframes(pcm.tobytes())


if __name__ == '__main__':
    main()
