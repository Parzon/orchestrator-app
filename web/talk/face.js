// What the app looks like and says about itself in one line, from its state. Pure, so that a wrong sign (above all
// about the microphone) is a failing test and not a surprise.

const NO_MIC = {
  refused: "The microphone is not allowed. Allow it for this page, or type.",
  missing: "This device has no microphone the page can use. You can type.",
  broken: "The microphone did not open. Tap to try again.",
  untouched: "Tap to begin",
};

export const NO_LINK = { network: "This device has no network", tailscale: "Turn on Tailscale", server: "The server cannot be reached", login: "Tap to log in again", service: "The server is there, but the orchestrator does not answer" };

/** { look: "ready" | "hearing" | "thinking" | "speaking" | "needs" | "off", line, detail } */
export function faceOf({ mic, take, free, running, online, wrong, blocked, hint, speaking, held, entry, captain = "" }) {
  if (take?.ending) return { look: "thinking", line: "Sending" };
  if (take) return mic === "open" ? { look: "hearing", line: hearing(take) } : { look: "ready", line: "Opening the microphone" };
  if (held) return { look: "thinking", line: "Making out the words" };
  if (speaking) return { look: "speaking", line: "Tap to interrupt" };
  if (blocked) return { look: "needs", line: "Tap to hear the answer" };
  const going = entry && ofEntry(entry, online ? null : NO_LINK[wrong], captain);
  if (going) return going;
  if (!online) return { look: "off", line: NO_LINK[wrong] };
  if (NO_MIC[mic]) return { look: mic === "untouched" ? "ready" : "needs", line: NO_MIC[mic] };
  if (hint) return { look: "needs", line: hint };
  if (mic === "opening") return { look: "ready", line: "Opening the microphone" };
  if (mic === "open") return { look: "ready", line: "Listening. Tap to end" };
  return { look: "ready", line: free ? (running ? "One moment" : "Tap to begin") : "Hold to talk, or tap" };
}

function hearing(take) {
  if (take.by === "hold") return take.leaving ? "Let go to forget it" : "Let go to send";
  return take.by === "tap" ? "Tap to send" : "Listening to you";
}

function ofEntry(entry, noLink, captain) {
  if (entry.delivery === "asks") return { look: "needs", line: "This was not sent. Send it now?" };
  if (entry.delivery === "kept" && noLink) return { look: "off", line: `${noLink}. Your words are kept` };
  if (noLink) return { look: "off", line: noLink };
  if (entry.delivery !== "arrived") return { look: "thinking", line: "Sending" };
  if (entry.state === "confirm") return { look: "needs", line: entry.confirm?.login ? "Yes needs your Face ID" : entry.confirm?.tap ? "Your tap decides" : "Yes or no?" };
  if (entry.state === "hearing") return { look: "thinking", line: "Making out the words" };
  if (entry.state === "thinking") return { look: "thinking", line: entry.to ? `${entry.to.name} is thinking` : `${captain} is thinking` };
  if (entry.state !== "working") return null;
  const step = entry.steps.findLast((one) => one.state === "working");
  return { look: "thinking", line: step ? `${step.name}: ${step.activity || "at work"}` : "Working" };
}
