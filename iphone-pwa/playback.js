// Shared, deterministic queue selection for manual skips and automatic playback.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MexPlayback = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function nextIndex({ length, index, direction = 1, automatic = false, repeat = 'off', shuffle = false, previous = [], played = [] }, random = Math.random) {
    if (!length || index < 0 || index >= length) return -1;
    if (automatic && repeat === 'one') return index;
    if (direction < 0 && shuffle && previous.length) {
      const last = previous[previous.length - 1];
      if (last >= 0 && last < length) return last;
    }
    if (shuffle && length > 1) {
      let choices = Array.from({ length }, (_, i) => i).filter(i => i !== index);
      if (direction > 0) {
        const unplayed = choices.filter(i => !played.includes(i));
        if (unplayed.length) choices = unplayed;
        else if (automatic && repeat !== 'all') return -1;
      }
      return choices[Math.min(choices.length - 1, Math.floor(random() * choices.length))];
    }
    const candidate = index + direction;
    if (candidate >= 0 && candidate < length) return candidate;
    if (automatic && repeat !== 'all') return -1;
    return (candidate + length) % length;
  }
  return { nextIndex };
});
