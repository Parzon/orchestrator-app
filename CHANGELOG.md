# Changelog

What changed for someone using this. Newest first.

## Unreleased
- A yes that needs Face ID asks for it and goes on. Answers of a locked agent are shown after it.

## 0.4.0
- The first page: the Captain and his agents round him, what is going on, who needs you.
- Speak over an answer and it stops; it knows how far you heard it. A "mhm" lets it go on.
- Hands-free is the default, and lasts until you end it or say nothing for two minutes.
- Natural pauses between sentences.
- Talk to one agent alone.
- The orchestrator is woken while you still speak: the first answer comes sooner.

## 0.3.1
- Works behind a login (front-door): when it has expired, no words are lost, and the app goes to the login and back.
- Says "Turn on Tailscale" only on a Tailscale address.
- Without a connection only the app's own files are answered from the phone.

## 0.3.0
- Soft sounds: listening, sent, working, a result, nothing heard, trouble, closed. With a switch.
- What an agent does is shown and no longer spoken.
- The first press does not wait for the voice detector any more, and 0.3 seconds after lifting the finger are recorded.
- A recording that is too short or without any voice is answered on the phone at once.

## 0.2.0
- One screen with two states: the large globe when it is empty, a chat with the globe as its talk button otherwise. The text field is always there.
- What an agent sends to look at is folded under the answer.
- Hands-free is a setting, begins with a tap and ends after thirty seconds of silence. Nothing but a touch opens the microphone.
- Room mode is gone: a room gets its own device with a wake word (room-voice).

## 0.1.0
- Hold or tap to talk, hands-free, typing; the answer sentence by sentence, with a tap to interrupt.
- Agents at work, content to look at, questions that wait for a tap, results of slow work.
- Room mode with a clock, dark hours and a screen that stays on.
- Words are kept without a connection and sent once; the app opens without one and says what is wrong.
- A demo without a server, a pretend orchestrator for tests, and an agent that answers questions about the app.
