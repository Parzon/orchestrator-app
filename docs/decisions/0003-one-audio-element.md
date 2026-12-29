# 0003. The answer is played by one audio element, and measured from its data

Date: 2026-12-29

**Situation.** The globe should show the voice that is really heard. The usual way, Web Audio with an analyser, can stay silent for ever after a Home Screen app returns from the background (WebKit 291892).

**Choice.** One `<audio>` element, unlocked by the first touch, whose source is set again for each sentence. The WAV data is read as well, and the bands for the globe are computed at the element's position in time. Sentences are fetched one ahead, so that a slow way makes no gap.

**Rejected.** One element for each sentence (each needs its own touch on iPhones); Ogg Opus (the levels could then not be read from the data).

**Cost.** WAV is 32 to 48 kB for each second. Over mobile data that is more than Opus; not measured on a real mobile link.
