// Hard water or open water? Sets <html data-water="hard|open"> before the page draws, so
// theme.css picks the right look with no flash. Loaded in <head>, right after settings.js.
//
//   Hard water: November to March (the ice season). Open water: April to October.
// The admin can force either look on this device (Settings → Season) to preview it.
(function () {
  function waterFor(date) {
    const month = date.getMonth(); // 0 = January
    return month >= 10 || month <= 2 ? 'hard' : 'open';
  }

  function currentWater() {
    const override = window.GillbertSettings ? GillbertSettings.get('waterOverride') : 'auto';
    return override === 'hard' || override === 'open' ? override : waterFor(new Date());
  }

  // A season's dates and name, from the calendar (not the admin's look override). offset 0 is
  // the season we're in; -1 the same kind a year earlier (last winter's ice, or last summer).
  //   { from: '2026-11-01', to: '2027-03-31', label: 'Hard water 2026–27', water: 'hard' }
  function seasonRange(offset = 0, now = new Date()) {
    const m = now.getMonth();
    let y = now.getFullYear() + offset;
    if (m >= 10 || m <= 2) {
      if (m <= 2) y -= 1;   // January to March belong to the winter that started last November
      return { from: `${y}-11-01`, to: `${y + 1}-03-31`, label: `Hard water ${y}–${String(y + 1).slice(2)}`, water: 'hard' };
    }
    return { from: `${y}-04-01`, to: `${y}-10-31`, label: `Open water ${y}`, water: 'open' };
  }

  window.GillbertWater = {
    current: currentWater,
    isHard: () => currentWater() === 'hard',
    // Which season a given date falls in (used to match past catches to today's season)
    forDate: waterFor,
    season: seasonRange,
    // Re-apply after the admin changes the override
    apply() { document.documentElement.dataset.water = currentWater(); },
  };
  window.GillbertWater.apply();
})();
