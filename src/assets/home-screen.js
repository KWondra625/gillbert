// Gillbert on Your Phone: shows the Add to Home Screen steps for the phone you're on.
//   Already opened from the home screen -> "You're all set"
//   iPhone / iPad -> the Share steps (iPhone browsers have no install prompt of their own)
//   Android       -> an Install button when Chrome offers one, else the browser menu steps
//   A computer    -> "open this on your phone"
(function () {
  const $ = (id) => document.getElementById(id);

  const installed = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  // iPads can report themselves as a Mac: a touch screen gives them away (same test as Catch Notifications)
  const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/.test(navigator.userAgent);
  const isIpad = /iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  if (installed) {
    $('installedCard').hidden = false;
    $('introCard').hidden = true;
    $('otherPhone').hidden = true;
    return;
  }

  if (isIos) {
    $('iosSteps').hidden = false;
    // Safari's Share button is at the bottom on iPhone; on iPad, and in Chrome, it's at the top right
    const chromeIos = /CriOS/.test(navigator.userAgent);
    $('shareWhere').textContent = chromeIos ? 'next to the address bar at the top'
      : isIpad ? 'at the top right' : 'at the bottom of the screen';
    $('shareBrowser').textContent = chromeIos ? 'In Chrome' : 'In Safari';
    $('otherPhoneSummary').textContent = 'Steps for an Android phone';
  } else if (isAndroid) {
    $('androidSteps').hidden = false;
    $('otherPhoneSummary').textContent = 'Steps for an iPhone';
  } else {
    $('computerCard').hidden = false;
  }

  // Chrome on Android fires this when Gillbert can be installed: swap the menu steps for one button.
  let deferred = null;
  window.addEventListener('beforeinstallprompt', (event) => {
    if (!isAndroid) return;
    event.preventDefault();
    deferred = event;
    $('installButton').disabled = false;
    $('androidButtonCard').hidden = false;
    $('androidMenuCard').hidden = true;
  });

  $('installButton').addEventListener('click', async () => {
    if (!deferred) return;
    const button = $('installButton');
    button.disabled = true;
    let outcome = 'dismissed';
    try {
      deferred.prompt();
      ({ outcome } = await deferred.userChoice);
    } catch (e) {
      // Chrome refused the prompt: fall back to the menu steps below
    } finally {
      deferred = null; // Chrome's prompt works once; it may offer a new one later
      $('androidButtonCard').hidden = true;
      // Said no for now (or it failed): the browser menu still works any time.
      if (outcome !== 'accepted') $('androidMenuCard').hidden = false;
    }
  });

  // Installed from this page: say so, and point at the new icon.
  window.addEventListener('appinstalled', () => {
    $('androidSteps').hidden = true;
    $('iosSteps').hidden = true;
    $('computerCard').hidden = true;
    $('introCard').hidden = true;
    $('otherPhone').hidden = true;
    $('installedCard').hidden = false;
    $('installedCard').querySelector('p').textContent = 'Gillbert is on your home screen. Open it from its icon from now on.';
  });
})();
