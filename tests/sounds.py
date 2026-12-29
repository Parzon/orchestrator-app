"""Microphone recordings for Chrome, put together from tests/speech and noise that is made here."""

import array
import math
import random
import wave
from pathlib import Path

SPEECH = Path(__file__).parent / "speech"
RATE = 16000


def speech(name: str) -> array.array:
    """The samples of tests/speech/NAME.wav."""
    with wave.open(str(SPEECH / f"{name}.wav")) as file:
        return array.array("h", file.readframes(file.getnframes()))


def level(samples: array.array) -> float:
    return math.sqrt(sum(sample * sample for sample in samples) / len(samples))


def recording(file: Path, *parts: str | float, noise_db: float | None = None) -> Path:
    """Write a WAV file: names are speech, numbers are seconds of silence, with a fan `noise_db` softer than the speech."""
    sound = array.array("h")
    voices = [speech(part) for part in parts if isinstance(part, str)]
    for part in parts:
        sound.extend(speech(part) if isinstance(part, str) else array.array("h", bytes(int(part * RATE) * 2)))
    if noise_db is not None:
        loud = level(voices[0]) * 10 ** (-noise_db / 20)
        sound = array.array(
            "h",
            (max(-32768, min(32767, int(a + b * loud))) for a, b in zip(sound, fan(len(sound)), strict=True)),
        )
    with wave.open(str(file), "wb") as out:
        out.setparams((1, 2, RATE, 0, "NONE", ""))
        out.writeframes(sound.tobytes())
    return file


def fan(count: int) -> list[float]:
    """Air and a motor of 100 Hz, with the level 1."""
    chance = random.Random(5)
    low, made = 0.0, []
    for i in range(count):
        low = 0.97 * low + chance.gauss(0, 0.24)
        made.append(
            low + 0.6 * math.sin(2 * math.pi * 100 * i / RATE) + 0.3 * math.sin(2 * math.pi * 300 * i / RATE)
        )
    power = math.sqrt(sum(value * value for value in made) / count)
    return [value / power for value in made]
