function updateScreen() {
  const failed = location.hash === '#failed';
  document.getElementById("heading").textContent =
    failed ? "Your studio couldn’t start." : 'Opening your studio…';
  document.getElementById("message").textContent =
    failed ? "Try again, or copy a message for your chat." : 'Starting the app…';
  document.getElementById("recovery").hidden = !failed;
}
window.addEventListener('hashchange', updateScreen);
updateScreen();
document.getElementById("retry").onclick = () =>
  window.shortsFactory.retryStartup();
document.getElementById("save").onclick = async () => {
  try {
    const result = await window.shortsFactory.submitFeedback({
      location: "App startup",
      description: "The app could not start.",
      summary: "Studio could not start",
      recent_events: [{ code: "startup_failed", at: new Date().toISOString() }],
    });
    document.getElementById("result").textContent = result.copied
      ? "Copied. Paste it into your Codex or Claude chat."
      : "Could not copy the message. Try again.";
  } catch {
    document.getElementById("result").textContent =
      "Could not copy the message. Try again.";
  }
};
// Start-up upkeep: older clips catching up with the newest version before the studio opens.
window.shortsFactory.onStartupProgress?.((step) => {
  if (location.hash === '#failed') return;
  document.getElementById("heading").textContent = step.heading;
  document.getElementById("message").textContent = step.message;
  const bar = document.getElementById("upkeep-progress");
  bar.max = Math.max(1, step.total);
  bar.value = Math.min(step.done, bar.max);
  document.getElementById("upkeep").hidden = false;
});
document.getElementById("skip").onclick = () => {
  document.getElementById("skip").disabled = true;
  document.getElementById("message").textContent = "Stopping safely…";
  void window.shortsFactory.skipStartupWork?.();
};
